import { IDBFactory } from 'fake-indexeddb';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { DiagnosticApp, type EnginePort } from '../../src/app/diagnosticApp';
import {
  MAX_ARCHIVE_BYTES,
  createArchive,
  parseArchive,
  serializeArchive,
} from '../../src/persistence/archive';
import type { PersistentStoragePort } from '../../src/persistence/persistentStorage';
import type { WorldLockPort } from '../../src/persistence/worldLock';
import {
  openSaveStore,
  type SaveOptions,
  type SaveOutcome,
  type SaveStore,
} from '../../src/persistence/store';
import { monthIndexToCalendar } from '../../src/simulation/core/clock';
import type { Command, CommandResult } from '../../src/simulation/core/commands';
import { executeCommand, runQuery } from '../../src/simulation/core/engine';
import { hashWorldState } from '../../src/simulation/core/state';
import { createWorld } from '../../src/simulation/core/state';
import type { WorldEvent, WorldState } from '../../src/simulation/core/types';
import { createM1TestWorldWithTrainingTarget } from '../fixtures/m1Content';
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
  private interruptNext = false;
  private failNextSnapshot = false;
  private failNextInitLoaded = false;
  private failNextWorldSummary = false;
  readonly advanceRequests: AdvanceRequest[] = [];
  readonly commandRequests: Command[] = [];
  loadedState: WorldState | null = null;
  createdSeed: string | null = null;
  initNewCalls = 0;

  constructor(private readonly worldFactory: (seed: string) => WorldState = (seed) => createWorld({ seed })) {}

  async initNew(seed: string): Promise<ReadyMessage> {
    this.initNewCalls += 1;
    this.createdSeed = seed;
    this.state = this.worldFactory(seed);
    return readyOf(this.state);
  }

  async initLoaded(state: WorldState): Promise<ReadyMessage> {
    if (this.failNextInitLoaded) {
      this.failNextInitLoaded = false;
      throw new Error('simulated loaded-world initialization failure');
    }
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
      if (this.interruptNext) {
        this.interruptNext = false;
        this.state = state;
        return {
          status: 'interrupted',
          commandId: request.commandId,
          revision: state.revision,
          monthsCompleted: completed,
          monthsRequested: request.months,
          pauseReason: 'FOCUSED_CHARACTER_DIED',
          eventId: events.at(-1)?.id ?? 'evt_0000000001',
          events,
        };
      }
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

  async command(command: Command): Promise<CommandResult> {
    this.commandRequests.push(command);
    const outcome = executeCommand(this.state as WorldState, command);
    this.state = outcome.state;
    return outcome.result;
  }

  interruptNextAdvance(): void {
    this.interruptNext = true;
  }

  async query(_requestId: string, query: Query): Promise<QueryResult> {
    if (query.kind === 'world_summary' && this.failNextWorldSummary) {
      this.failNextWorldSummary = false;
      throw new Error('simulated recovery summary query failure');
    }
    if (query.kind === 'snapshot' && this.failNextSnapshot) {
      this.failNextSnapshot = false;
      throw new Error('simulated snapshot query failure');
    }
    return runQuery(this.state as WorldState, query);
  }

  failSnapshotQueryOnce(): void {
    this.failNextSnapshot = true;
  }

  failLoadedInitializationOnce(): void {
    this.failNextInitLoaded = true;
  }

  failWorldSummaryOnce(): void {
    this.failNextWorldSummary = true;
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
    private readonly failAtRevision: number | undefined,
    private readonly failListAfterSave = false,
    private readonly failLoadAs: 'corrupt' | 'incompatible' | 'throw' | undefined,
  ) {}

  private failNextList = false;

  async save(state: WorldState, options?: SaveOptions): Promise<SaveOutcome> {
    this.attempts.push(state.revision);
    if (this.failAtRevision !== undefined && state.revision >= this.failAtRevision) {
      throw new Error(`simulated persistence failure at revision ${state.revision}`);
    }
    const outcome = await this.inner.save(state, options);
    if (this.failListAfterSave) this.failNextList = true;
    return outcome;
  }

  async load(worldId: string) {
    if (this.failLoadAs === 'throw') throw new Error('simulated durable-head read failure');
    if (this.failLoadAs === 'corrupt') {
      return { status: 'corrupt' as const, worldId, problems: ['simulated unreadable head'] };
    }
    if (this.failLoadAs === 'incompatible') {
      return { status: 'incompatible' as const, worldId, storedEngineVersion: '0.2.0', storedSchemaVersion: 2 };
    }
    return await this.inner.load(worldId);
  }

  async listWorlds() {
    if (this.failNextList) {
      this.failNextList = false;
      throw new Error('simulated saved-world list refresh failure');
    }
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
    failListAfterSave?: boolean;
    failLoadAs?: 'corrupt' | 'incompatible' | 'throw';
    worldFactory?: (seed: string) => WorldState;
    worldLock?: WorldLockPort;
  } = {},
) {
  const engine = new InMemoryEngine(options.worldFactory);
  const store = openSaveStore({
    indexedDB: options.factory ?? new IDBFactory(),
    dbName: options.dbName ?? `app-test-${(dbCounter += 1)}`,
    now: () => 1000,
  });
  const port =
    options.failSaveAtRevision === undefined && !options.failListAfterSave && !options.failLoadAs
      ? store
      : new FailingSaveStore(
        store,
        options.failSaveAtRevision,
        options.failListAfterSave,
        options.failLoadAs,
      );
  const app = new DiagnosticApp({
    client: engine,
    store: port,
    now: () => options.now ?? 1_700_000_000_000,
    storage: options.storage,
    worldLock: options.worldLock,
  });
  return { app, engine, store };
}

type StorageOutcome = 'granted' | 'denied' | 'rejected' | 'unavailable';

function storagePortFor(outcome: StorageOutcome): PersistentStoragePort | null {
  switch (outcome) {
    case 'granted':
      return { persist: async () => true };
    case 'denied':
      return { persist: async () => false };
    case 'rejected':
      return {
        persist: async () => {
          throw new Error('simulated storage manager rejection');
        },
      };
    case 'unavailable':
      return null;
  }
}

/** Phrases that would falsely promise immunity from browser eviction. */
const EVICTION_IMMUNITY_CLAIMS = [
  'protected from eviction',
  'immune from eviction',
  'will not be evicted',
  'guaranteed to persist',
  'permanent storage',
];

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

  it('[M1-CORE-08][M1-PROP-05] logs generated simulation failures with reproducible context', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 0xffff }), async (run) => {
      const seed = `failure-context-${run}`;
      const { app, engine } = createApp();
      await app.createWorld(seed);
      const summary = app.getState().summary;
      if (!summary) throw new Error('missing world summary');
      engine.advance = async () => { throw new Error(`injected simulation failure ${run}`); };

      await app.advance(1);

      const text = [app.getState().status, ...app.getState().log].map((entry) => entry.text).join('\n');
      expect(text).toContain(`injected simulation failure ${run}`);
      expect(text).toContain(`seed=${seed}`);
      expect(text).toContain(`revision=${summary.revision}`);
      expect(text).toContain(`command=ui-${summary.worldId}-${summary.revision}-1#0`);
      expect(text).toContain('subsystem=simulation');
    }), { seed: 20261101, numRuns: 4 });
  });

  it('[M1-CORE-08][M1-PROP-06] logs requested revision for generated rejected commands', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 100 }), async (revisionDelta) => {
      const { app, engine } = createApp();
      await app.createWorld(`rejected-context-${revisionDelta}`);
      const summary = app.getState().summary;
      if (!summary) throw new Error('missing world summary');
      engine.advance = async (request) => ({
        status: 'rejected',
        commandId: request.commandId,
        revision: summary.revision + revisionDelta,
        code: 'STALE_REVISION',
        message: 'simulated stale revision',
      });

      await app.advance(1);

      const text = [app.getState().status, ...app.getState().log].map((entry) => entry.text).join('\n');
      expect(text).toContain(`revision=${summary.revision}`);
      expect(text).not.toContain(`revision=${summary.revision + revisionDelta}`);
      expect(text).toContain(`command=ui-${summary.worldId}-${summary.revision}-1#0`);
      expect(text).toContain('subsystem=simulation');
    }), { seed: 20261102, numRuns: 5 });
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

  it('[M2-UI-01] shows the focused-death pause and resumes the same advance request', async () => {
    const { app, engine } = createApp();
    await app.createWorld('pause-ui-seed');
    engine.interruptNextAdvance();

    await app.advance(3);

    expect(engine.advanceRequests).toHaveLength(1);
    expect(engine.advanceRequests[0]).toMatchObject({ interruptionPolicy: 'important-events' });
    expect(app.getState().status).toMatchObject({ tone: 'warn' });
    expect(app.getState().status.text).toContain('FOCUSED_CHARACTER_DIED');
    expect(app.getState().status.text).toContain('1 of 3 months');
    expect(app.getState()).toMatchObject({
      pendingAdvance: { monthsRequested: 3, monthsCompleted: 1 },
    });

    await app.advance(1);
    expect(engine.advanceRequests).toHaveLength(1);
    expect(app.getState()).toMatchObject({
      pendingAdvance: { monthsRequested: 3, monthsCompleted: 1 },
    });

    await (app as DiagnosticApp & { resumeAdvance(): Promise<void> }).resumeAdvance();

    expect(engine.advanceRequests).toHaveLength(3);
    expect(engine.advanceRequests[1]?.commandId).toBe(`${engine.advanceRequests[0]?.commandId?.replace(/#0$/, '')}#1`);
    expect(engine.advanceRequests[2]?.commandId).toBe(`${engine.advanceRequests[0]?.commandId?.replace(/#0$/, '')}#2`);
    expect(app.getState()).toMatchObject({ pendingAdvance: null });
    expect(app.getState().summary?.tickCount).toBe(3);
  });

  it('[M2-UI-02] routes focus, birth and teaching controls through durable M2 commands', async () => {
    const fixture: { state?: WorldState } = {};
    const { app, engine, store } = createApp({
      worldFactory: (seed) => {
        const state = createM1TestWorldWithTrainingTarget(seed, 1000);
        const teacher = state.characters[0]!;
        const learner = state.characters[1]!;
        teacher.skills.ninjutsu!.xp = 100;
        state.goals.find((goal) => goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu')!.progress = 100;
        learner.locationId = teacher.locationId;
        fixture.state = state;
        return state;
      },
    });
    const actions = app as DiagnosticApp & {
      setFocus(characterId: string | null): Promise<void>;
      createBirth(payload: { templateId: string; locationId: string; biologicalParentIds: string[]; socialParentIds: string[] }): Promise<void>;
      startTeaching(payload: { teacherId: string; learnerId: string; skillId: string }): Promise<void>;
    };
    await app.createWorld('m2-ui-commands');
    const source = fixture.state;
    if (!source) throw new Error('M2 fixture did not initialize');
    const teacher = source.characters[0]!;
    const learner = source.characters[1]!;

    await actions.setFocus(teacher.characterId);
    await actions.createBirth({
      templateId: teacher.templateId,
      locationId: teacher.locationId,
      biologicalParentIds: [teacher.characterId],
      socialParentIds: [],
    });
    await actions.startTeaching({ teacherId: teacher.characterId, learnerId: learner.characterId, skillId: 'ninjutsu' });

    const loaded = await store.load(source.worldId);
    expect(engine.commandRequests.map((command) => command.kind)).toEqual(['set_focus', 'create_birth', 'start_teaching']);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') throw new Error(`expected saved M2 world, got ${loaded.status}`);
    expect(loaded.state.revision).toBe(3);
    expect(loaded.state.focusCharacterId).toBe(teacher.characterId);
    expect(loaded.state.characters).toHaveLength(source.characters.length + 1);
    expect(loaded.state.parentage).toContainEqual(expect.objectContaining({ childId: loaded.state.characters.at(-1)?.characterId }));
    expect(loaded.state.activities).toHaveLength(1);
    expect(loaded.state.activities[0]).toMatchObject({ kind: 'teach', teacherId: teacher.characterId, learnerId: learner.characterId });
  });

  it('[M2-UI-01] inspector history reads archived events evicted from the rolling window', async () => {
    const seed = 'm2-inspector-archive-history';
    const archivedState = createM1TestWorldWithTrainingTarget(seed, 1000);
    const character = archivedState.characters[0]!;
    const initialization = archivedState.events.find((event) =>
      event.type === 'character_initialized' && event.payload.characterId === character.characterId,
    );
    if (!initialization) throw new Error('missing character initialization event');

    const rollingState = structuredClone(archivedState);
    rollingState.events = rollingState.events.filter((event) => event.id !== initialization.id);
    rollingState.diagnostics.eventsDropped += 1;
    const { app, store } = createApp({ worldFactory: () => structuredClone(rollingState) });
    await store.save(archivedState);
    await app.createWorld(seed);
    await app.inspectCharacter(character.characterId);

    expect(app.getState().characterInspector?.history).toContainEqual(initialization);
    store.close();
  });

  it('[M2-UI-03][M2-PROP] inspecting generated characters does not change observer focus', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 100_000 }),
      fc.integer({ min: 0, max: 2 }),
      async (seedIndex, characterIndex) => {
        const { app, store } = createApp({
          worldFactory: (seed) => createM1TestWorldWithTrainingTarget(seed, 1000),
        });
        try {
          await app.createWorld(`m2-inspector-focus-${seedIndex}`);
          const character = app.getState().characterRoster?.characters[characterIndex];
          if (!character) throw new Error('generated world did not contain the selected character');

          await app.inspectCharacter(character.characterId);

          expect(app.getState().selectedCharacterId).toBe(character.characterId);
          expect(app.getState().characterInspector?.focusCharacterId).toBeNull();
        } finally {
          store.close();
        }
      },
    ), { seed: 20261130, numRuns: 12 });
  });

  it('[M2-UI-01] restores evicted character events across generated rolling-window prefixes', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 100_000 }),
      fc.integer({ min: 1, max: 3 }),
      async (seedIndex, prefixLength) => {
        const seed = `m2-inspector-property-${seedIndex}`;
        const archivedState = createM1TestWorldWithTrainingTarget(seed, 1000);
        const initializationCount = archivedState.events.filter((event) => event.type === 'character_initialized').length;
        const removedCount = Math.min(prefixLength, initializationCount);
        const evictedInitialization = archivedState.events.slice(0, removedCount)
          .find((event) => event.type === 'character_initialized');
        if (!evictedInitialization || evictedInitialization.type !== 'character_initialized') {
          throw new Error('fixture has no evicted character initialization event');
        }

        const rollingState = structuredClone(archivedState);
        rollingState.events = rollingState.events.slice(removedCount);
        rollingState.diagnostics.eventsDropped += removedCount;
        const { app, store } = createApp({ worldFactory: () => structuredClone(rollingState) });
        try {
          await store.save(archivedState);
          await app.createWorld(seed);
          await app.inspectCharacter(evictedInitialization.payload.characterId);

          const history = app.getState().characterInspector?.history ?? [];
          const sequences = history.map((event) => event.sequence);
          expect(history).toContainEqual(evictedInitialization);
          expect(new Set(history.map((event) => event.id)).size).toBe(history.length);
          expect(sequences).toEqual([...sequences].sort((left, right) => left - right));
        } finally {
          store.close();
        }
      },
    ), { seed: 20261130, numRuns: 12 });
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

  it('[M2-ARCH-08][M2-PROP-13] never persists a portable import when target locking fails', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 10_000 }),
      fc.constantFrom<'locked' | 'unavailable'>('locked', 'unavailable'),
      async (run, targetLockFailure) => {
        const source = createApp();
        try {
          await source.app.createWorld(`locked-import-source-${run}`);
          const archiveText = await source.app.exportWorld();
          if (!archiveText) throw new Error('missing portable archive');
          const targetWorldId = source.app.getState().summary?.worldId;
          if (!targetWorldId) throw new Error('missing imported world id');

          let heldWorldId: string | null = null;
          const worldLock: WorldLockPort = {
            async acquire(worldId) {
              heldWorldId = null;
              if (worldId === targetWorldId) return targetLockFailure;
              heldWorldId = worldId;
              return 'owned';
            },
            release() {
              heldWorldId = null;
            },
          };
          const factory = new IDBFactory();
          const dbName = `locked-import-${run}`;
          const protectedTarget = createApp({ worldLock, factory, dbName });
          try {
            await protectedTarget.app.createWorld(`active-import-target-${run}`);
            const activeWorldId = protectedTarget.app.getState().summary?.worldId;
            expect(activeWorldId).toBe(heldWorldId);

            await protectedTarget.app.importWorld(archiveText);

            expect((await protectedTarget.store.load(targetWorldId)).status).toBe('empty');
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
              const request = factory.open(dbName);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            try {
              const tx = db.transaction(['worlds', 'objectiveArchives', 'objectiveEvents'], 'readonly');
              const read = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              const [head, archiveHeader, eventRecords] = await Promise.all([
                read(tx.objectStore('worlds').get(targetWorldId)),
                read(tx.objectStore('objectiveArchives').get(targetWorldId)),
                read(tx.objectStore('objectiveEvents').getAll()),
              ]);
              expect(head).toBeUndefined();
              expect(archiveHeader).toBeUndefined();
              expect((eventRecords as Array<{ worldId?: string }>).filter((record) => record.worldId === targetWorldId))
                .toEqual([]);
            } finally {
              db.close();
            }
            expect(protectedTarget.app.getState().summary?.worldId).toBe(activeWorldId);
            expect(protectedTarget.app.getState().readOnly).toBe(false);
            expect(protectedTarget.app.getState().lockState).toBe('owned');
            expect(heldWorldId).toBe(activeWorldId);
            expect(protectedTarget.app.getState().status.text).toMatch(
              targetLockFailure === 'locked'
                ? /^Import cancelled: The imported timeline is read-only because another tab owns it\. The previous world remains writable\.$/
                : /^Import cancelled: The imported timeline cannot be safely written because timeline locking is unavailable\. The previous world remains writable\.$/,
            );
          } finally {
            protectedTarget.store.close();
          }
        } finally {
          source.store.close();
        }
      }
    ), { seed: 20261130, numRuns: 10 });
  });

  it('[M2-ARCH-08][M2-PROP-14] cleans up target ownership after failed install with or without a previous world', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 10_000 }),
      fc.boolean(),
      async (run, hasPreviousWorld) => {
        const source = createApp();
        let previousWorldId: string | null = null;
        let heldWorldId: string | null = null;
        const worldLock: WorldLockPort = {
          async acquire(worldId) {
            heldWorldId = null;
            heldWorldId = worldId;
            return 'owned';
          },
          release() {
            heldWorldId = null;
          },
        };
        const target = createApp({ worldLock });
        try {
          await source.app.createWorld(`failed-import-source-${run}`);
          const archiveText = await source.app.exportWorld();
          if (!archiveText) throw new Error('missing portable archive');
          if (hasPreviousWorld) {
            const previousSeed = `active-before-failed-import-${run}`;
            previousWorldId = createWorld({ seed: previousSeed }).worldId;
            await target.app.createWorld(previousSeed);
          }
          target.store.installPortableWorld = async () => {
            throw new Error('simulated portable install failure');
          };

          await target.app.importWorld(archiveText);

          expect(target.app.getState().summary?.worldId ?? null).toBe(previousWorldId);
          expect(target.app.getState().lockState).toBe(hasPreviousWorld ? 'owned' : 'none');
          expect(target.app.getState().readOnly).toBe(false);
          expect(heldWorldId).toBe(previousWorldId);
          expect(target.app.getState().status.text).toContain('simulated portable install failure');
        } finally {
          source.store.close();
          target.store.close();
        }
      },
    ), { seed: 20261130, numRuns: 8 });
  });

  it('[M2-ARCH-08][M2-PROP-15] reports when a failed portable import cannot restore the previous lock', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 10_000 }),
      fc.constantFrom<'locked' | 'unavailable'>('locked', 'unavailable'),
      async (run, restoreFailure) => {
        const source = createApp();
        let previousWorldId: string | null = null;
        let previousLockAttempts = 0;
        let heldWorldId: string | null = null;
        const worldLock: WorldLockPort = {
          async acquire(worldId) {
            heldWorldId = null;
            if (worldId === previousWorldId) {
              previousLockAttempts += 1;
              if (previousLockAttempts > 1) return restoreFailure;
            }
            heldWorldId = worldId;
            return 'owned';
          },
          release() {
            heldWorldId = null;
          },
        };
        const target = createApp({ worldLock });
        try {
          await source.app.createWorld(`failed-import-source-restore-${run}`);
          const archiveText = await source.app.exportWorld();
          if (!archiveText) throw new Error('missing portable archive');
          const previousSeed = `active-before-failed-import-${run}`;
          previousWorldId = createWorld({ seed: previousSeed }).worldId;
          await target.app.createWorld(previousSeed);
          target.store.installPortableWorld = async () => {
            throw new Error('simulated portable install failure');
          };

          await target.app.importWorld(archiveText);

          expect(target.app.getState().summary?.worldId).toBe(previousWorldId);
          expect(target.app.getState().lockState).toBe(restoreFailure);
          expect(target.app.getState().readOnly).toBe(true);
          expect(heldWorldId).toBeNull();
          expect(target.app.getState().status.text).toContain(
            `Previous world lock restoration failed (${restoreFailure}); the active world is read-only.`,
          );
        } finally {
          source.store.close();
          target.store.close();
        }
      },
    ), { seed: 20261130, numRuns: 8 });
  });

  it('[M2-ARCH-03] exports and imports the complete durable objective history', async () => {
    let state = createWorld({ seed: 'full-history-export-seed' });
    const originalEvents: WorldEvent[] = [...state.events];
    for (let offset = 0; offset < 1200; offset += 10) {
      const outcome = executeCommand(state, {
        commandId: `full-history-${offset}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'advance',
        payload: { months: 10, interruptionPolicy: 'none' },
      });
      if (outcome.result.status !== 'applied') throw new Error(`long-run fixture failed: ${outcome.result.status}`);
      state = outcome.state;
      originalEvents.push(...outcome.result.events);
    }
    expect(originalEvents.length).toBeGreaterThan(1000);
    const { app, store } = createApp({ worldFactory: () => state });
    store.readArchivedObjectiveEvents = async () => originalEvents;
    await app.createWorld(state.seed);
    const worldId = state.worldId;

    const text = await app.exportWorld();
    if (!text) throw new Error('missing full-history export');
    const portable = JSON.parse(text) as {
      state: WorldState;
      objectiveHistory?: {
        formatVersion: number;
        archiveFloorSequence: number;
        headSequence: number;
        legacyEventsUnavailable: number;
        events: WorldEvent[];
        checksum: string;
      };
    };
    expect(portable.objectiveHistory).toBeDefined();
    const objectiveHistory = portable.objectiveHistory;
    if (!objectiveHistory) throw new Error('portable archive omitted full objective history');
    expect({
      formatVersion: objectiveHistory.formatVersion,
      archiveFloorSequence: objectiveHistory.archiveFloorSequence,
      headSequence: objectiveHistory.headSequence,
      legacyEventsUnavailable: objectiveHistory.legacyEventsUnavailable,
    }).toEqual({
      formatVersion: 1,
      archiveFloorSequence: portable.state.archiveFloorSequence,
      headSequence: portable.state.eventSequence,
      legacyEventsUnavailable: portable.state.legacyEventsUnavailable,
    });
    expect(objectiveHistory.events.map((event) => event.id)).toEqual(originalEvents.map((event) => event.id));
    expect(objectiveHistory.events).toHaveLength(portable.state.eventSequence - portable.state.archiveFloorSequence + 1);
    expect(objectiveHistory.checksum).toMatch(/^sha256:[a-f0-9]{64}$/);

    const imported = createApp();
    await imported.app.importWorld(text);
    const loaded = await imported.store.load(worldId);
    expect(loaded.status).toBe('loaded');
    expect(await imported.store.readArchivedObjectiveEvents?.(worldId)).toEqual(originalEvents);
  }, 120_000);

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

  it('[M0-PROP-12] never reads a generated file above the import byte limit', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 100_000 }),
      async (extraBytes) => {
        const { app } = createApp();
        let reads = 0;
        await app.importFile({
          size: MAX_ARCHIVE_BYTES + extraBytes,
          text: async () => {
            reads += 1;
            return '';
          },
        });
        expect(reads).toBe(0);
        expect(app.getState().busy).toBe(false);
        expect(app.getState().status.text).toContain('IMPORT_TOO_LARGE');
      },
    ), { seed: 20261118, numRuns: 10 });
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

  it('[M0-PROP-11] rejects generated fractional month counts without sending a command', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 600_999 }).filter((scaled) => scaled % 1000 !== 0),
      async (scaledMonths) => {
        const { app, engine } = createApp();
        await app.createWorld(`fractional-month-${scaledMonths}`);
        const priorRevision = app.getState().summary?.revision;
        await app.advance(scaledMonths / 1000);
        expect(app.getState().status.text).toMatch(/whole number/);
        expect(engine.advanceRequests).toHaveLength(0);
        expect(app.getState().summary?.revision).toBe(priorRevision);
      },
    ), { seed: 20261117, numRuns: 20 });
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

  it('[M0-PROP-02] never reports a month whose autosave failed', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 2, max: 6 }),
      fc.integer({ min: 1, max: 6 }),
      async (monthsRequested, failureCandidate) => {
        const failAt = 1 + (failureCandidate % monthsRequested);
        const { app, store } = createApp({ failSaveAtRevision: failAt });
        await app.createWorld(`autosave-property-${monthsRequested}-${failureCandidate}`);
        const worldId = app.getState().summary?.worldId;
        if (!worldId) throw new Error('missing active world');
        const reported: number[] = [];
        app.subscribe((state) => {
          const completed = state.progress?.completedMonths ?? 0;
          if (completed > 0 && !reported.includes(completed)) reported.push(completed);
        });

        await app.advance(monthsRequested);

        expect(reported).toEqual(Array.from({ length: failAt - 1 }, (_, index) => index + 1));
        expect(app.getState().summary?.revision).toBe(failAt - 1);
        expect((app.getState() as unknown as { lastPersistenceFailure?: unknown }).lastPersistenceFailure).toMatchObject({
          status: 'rejected',
          code: 'PERSISTENCE_FAILED',
          revision: failAt - 1,
          monthsCompleted: failAt - 1,
          monthsRequested,
        });
        const log = [app.getState().status, ...app.getState().log].map((entry) => entry.text).join('\n');
        expect(log).toContain(`revision=${failAt}`);
        expect(log).toContain('subsystem=persistence');
        const durable = await store.load(worldId);
        if (failAt === 1) {
          expect(durable.status).toBe('empty');
        } else {
          expect(durable.status).toBe('loaded');
          if (durable.status === 'loaded') expect(durable.revision).toBe(failAt - 1);
        }
      },
    ), { seed: 20261103, numRuns: 3 });
  });

  it('[M2-ARCH-01][M2-PROP] reports a structured failure at the last durable monthly boundary', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 2, max: 6 }),
      fc.integer({ min: 1, max: 6 }),
      async (monthsRequested, failureCandidate) => {
        const failAt = 1 + (failureCandidate % monthsRequested);
        const { app, store } = createApp({ failSaveAtRevision: failAt });
        await app.createWorld(`structured-save-failure-${monthsRequested}-${failureCandidate}`);
        const worldId = app.getState().summary?.worldId;
        if (!worldId) throw new Error('missing active world');

        await app.advance(monthsRequested);

        expect((app.getState() as unknown as { lastPersistenceFailure?: unknown }).lastPersistenceFailure).toMatchObject({
          status: 'rejected',
          code: 'PERSISTENCE_FAILED',
          revision: failAt - 1,
          monthsCompleted: failAt - 1,
          monthsRequested,
        });
        const durable = await store.load(worldId);
        if (failAt === 1) expect(durable.status).toBe('empty');
        else expect(durable.status === 'loaded' && durable.revision).toBe(failAt - 1);
      },
    ), { seed: 20261130, numRuns: 5 });
  });

  it('[M2-ARCH-05][M2-PROP] reports structured failures for every generated non-month command', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 2 }),
      fc.integer({ min: 0, max: 10_000 }),
      async (operationIndex, seedIndex) => {
        const seed = `non-month-save-failure-${operationIndex}-${seedIndex}`;
        const { app, store } = createApp({
          failSaveAtRevision: 1,
          worldFactory: (worldSeed) => {
            const state = createM1TestWorldWithTrainingTarget(worldSeed, 1000);
            const teacher = state.characters[0]!;
            const learner = state.characters[1]!;
            teacher.skills.ninjutsu!.xp = 100;
            state.goals.find((goal) => goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu')!.progress = 100;
            learner.locationId = teacher.locationId;
            return state;
          },
        });
        const actions = app as DiagnosticApp & {
          setFocus(characterId: string | null): Promise<void>;
          createBirth(payload: { templateId: string; locationId: string; biologicalParentIds: string[]; socialParentIds: string[] }): Promise<void>;
          startTeaching(payload: { teacherId: string; learnerId: string; skillId: string }): Promise<void>;
        };
        await app.createWorld(seed);
        await app.saveWorld();
        const before = await store.load(app.getState().summary!.worldId);
        if (before.status !== 'loaded') throw new Error(`Expected the pre-command durable head, got ${JSON.stringify(before)}`);
        const beforeEvents = await store.readArchivedObjectiveEvents?.(before.state.worldId);
        const [teacher, learner] = before.state.characters;
        if (!teacher || !learner) throw new Error('Expected teacher and learner');

        if (operationIndex === 0) await actions.setFocus(teacher.characterId);
        else if (operationIndex === 1) await actions.createBirth({
          templateId: teacher.templateId,
          locationId: teacher.locationId,
          biologicalParentIds: [teacher.characterId],
          socialParentIds: [],
        });
        else await actions.startTeaching({ teacherId: teacher.characterId, learnerId: learner.characterId, skillId: 'ninjutsu' });

        const result = (app.getState() as unknown as { lastPersistenceFailure?: Record<string, unknown> }).lastPersistenceFailure;
        expect(result).toMatchObject({ status: 'rejected', code: 'PERSISTENCE_FAILED', revision: 0 });
        expect(result).not.toHaveProperty('monthsCompleted');
        expect(result).not.toHaveProperty('monthsRequested');
        const after = await store.load(before.state.worldId);
        expect(after.status).toBe('loaded');
        if (after.status === 'loaded') {
          expect(hashWorldState(after.state)).toBe(hashWorldState(before.state));
          expect(await store.readArchivedObjectiveEvents?.(before.state.worldId)).toEqual(beforeEvents);
        }
        store.close();
      },
    ), { seed: 20261130, numRuns: 6 });
  });

  it('[M2-ARCH-01][M2-PROP] treats post-commit list refresh failures as warnings, not failed writes', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 2, max: 6 }),
      fc.integer({ min: 0, max: 10_000 }),
      async (monthsRequested, seedIndex) => {
        const { app, store } = createApp({ failListAfterSave: true });
        await app.createWorld(`post-commit-list-failure-${monthsRequested}-${seedIndex}`);
        const worldId = app.getState().summary?.worldId;
        if (!worldId) throw new Error('missing active world');
        const progress: number[] = [];
        app.subscribe((state) => {
          const completed = state.progress?.completedMonths ?? 0;
          if (completed > 0 && !progress.includes(completed)) progress.push(completed);
        });

        await app.advance(monthsRequested);

        expect(progress).toEqual(Array.from({ length: monthsRequested }, (_, index) => index + 1));
        expect(app.getState().summary?.revision).toBe(monthsRequested);
        expect(app.getState().lastPersistenceFailure).toBeNull();
        expect(app.getState().log.map((entry) => entry.text).join('\n')).toContain('Could not refresh saved worlds');
        const durable = await store.load(worldId);
        expect(durable.status).toBe('loaded');
        if (durable.status === 'loaded') expect(durable.revision).toBe(monthsRequested);
        store.close();
      },
    ), { seed: 20261130, numRuns: 5 });
  });

  it('[M2-ARCH-01][M2-PROP] never labels a pre-write snapshot query error as persistence failure', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 2, max: 6 }),
      fc.integer({ min: 0, max: 10_000 }),
      async (monthsRequested, seedIndex) => {
        const { app, engine, store } = createApp();
        const seed = `snapshot-query-failure-${monthsRequested}-${seedIndex}`;
        await app.createWorld(seed);
        const worldId = app.getState().summary?.worldId;
        if (!worldId) throw new Error('missing active world');
        engine.failSnapshotQueryOnce();

        await app.advance(monthsRequested);

        expect(app.getState().lastPersistenceFailure).toBeNull();
        expect([app.getState().status, ...app.getState().log].map((entry) => entry.text).join('\n'))
          .toContain('simulated snapshot query failure');
        expect(app.getState().summary?.revision).toBe(0);
        expect((await store.load(worldId)).status).toBe('empty');
        store.close();
      },
    ), { seed: 20261130, numRuns: 5 });
  });

  it('[M2-ARCH-05][M2-PROP] publishes structured failures for generated manual-save errors', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 10_000 }),
      async (seedIndex) => {
        const { app, store } = createApp({ failSaveAtRevision: 0 });
        const seed = `manual-save-failure-${seedIndex}`;
        await app.createWorld(seed);
        const worldId = app.getState().summary?.worldId;
        if (!worldId) throw new Error('missing active world');

        await app.saveWorld();

        expect(app.getState().lastPersistenceFailure).toMatchObject({
          status: 'rejected',
          code: 'PERSISTENCE_FAILED',
          commandId: null,
          revision: 0,
        });
        expect(app.getState().lastPersistenceFailure).not.toHaveProperty('monthsCompleted');
        expect(app.getState().lastPersistenceFailure).not.toHaveProperty('monthsRequested');
        expect((await store.load(worldId)).status).toBe('empty');
        store.close();
      },
    ), { seed: 20261130, numRuns: 5 });
  });

  it('[M2-ARCH-02][M2-PROP] blocks the active world when durable-head recovery cannot be verified', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 10_000 }),
      fc.constantFrom('corrupt' as const, 'incompatible' as const, 'throw' as const, 'initLoaded' as const, 'refresh' as const),
      async (seedIndex, recoveryFailure) => {
        const { app, engine, store } = createApp({
          failSaveAtRevision: 1,
          failLoadAs: recoveryFailure === 'corrupt' || recoveryFailure === 'incompatible' || recoveryFailure === 'throw'
            ? recoveryFailure
            : undefined,
        });
        const seed = `unverified-save-recovery-${seedIndex}`;
        await app.createWorld(seed);
        await app.saveWorld();
        if (recoveryFailure === 'initLoaded') engine.failLoadedInitializationOnce();
        if (recoveryFailure === 'refresh') engine.failWorldSummaryOnce();
        const worldId = app.getState().summary?.worldId;
        if (!worldId) throw new Error('missing active world');
        const initCallsBeforeAdvance = engine.initNewCalls;

        await app.advance(1);

        expect(engine.initNewCalls).toBe(initCallsBeforeAdvance);
        expect(app.getState().summary).toBeNull();
        expect(app.getState().characterRoster).toBeNull();
        expect(app.getState().lastPersistenceFailure).toBeNull();
        expect(app.getState().status.text).toContain('RECOVERY_FAILED');
        const actual = await store.load(worldId);
        expect(actual.status).toBe('loaded');
        if (actual.status === 'loaded') expect(actual.revision).toBe(0);
        store.close();
      },
    ), { seed: 20261130, numRuns: 10 });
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

  it('[M0-PROP-01] keeps UI command identity and state independent of clock across generated runs', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 1_000_000 }),
      fc.integer({ min: 1, max: 6 }),
      fc.tuple(fc.integer({ min: 1, max: 2_000_000_000_000 }), fc.integer({ min: 1, max: 2_000_000_000_000 }))
        .filter(([left, right]) => left !== right),
      async (seedIndex, months, [leftClock, rightClock]) => {
        const seed = `clock-property-${seedIndex}`;
        const left = createApp({ now: leftClock });
        const right = createApp({ now: rightClock });
        await left.app.initialize();
        await right.app.initialize();
        await left.app.createWorld(seed);
        await right.app.createWorld(seed);
        await left.app.advance(months);
        await right.app.advance(months);

        expect(left.engine.advanceRequests.map((request) => request.commandId))
          .toEqual(right.engine.advanceRequests.map((request) => request.commandId));
        expect(left.app.getState().summary?.hash).toBe(right.app.getState().summary?.hash);
      },
    ), { seed: 20261104, numRuns: 3 });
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

  it('[M0-UI-10][M0-PROP-13] discloses eviction risk for every generated persistent-storage outcome', async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom<StorageOutcome>('granted', 'denied', 'rejected', 'unavailable'),
      async (outcome) => {
        const { app, store } = createApp({ storage: storagePortFor(outcome) });
        try {
          await app.initialize();

          const { log, status } = app.getState();
          expect(log).toHaveLength(1);
          const notice = log[0]!;
          const text = notice.text.toLowerCase();

          // A grant is advisory: no outcome may promise immunity from eviction.
          for (const claim of EVICTION_IMMUNITY_CLAIMS) expect(text).not.toContain(claim);
          // The notice is logged, never promoted to the primary status line.
          expect(status).toEqual({ tone: 'idle', text: 'Ready. Create a world to begin.' });

          if (outcome === 'granted') {
            expect(notice.tone).toBe('ok');
            expect(notice.text).toContain('Persistent storage granted');
            expect(text).toContain('may still evict');
            expect(text).not.toContain('not granted');
          } else if (outcome === 'denied') {
            expect(notice.tone).toBe('warn');
            expect(notice.text).toContain('was not granted');
            expect(text).toContain('may evict');
            expect(text).not.toContain('persistent storage granted');
          } else {
            // A missing port and a rejecting persist() are both unavailable.
            expect(notice.tone).toBe('warn');
            expect(text).toContain('unavailable');
            expect(text).not.toContain('persistent storage granted');
            expect(text).toContain('backup');
          }
        } finally {
          store.close();
        }
      },
    ), {
      seed: 20261118,
      numRuns: 12,
      // The historical granted-but-evictable counterexample is always exercised.
      examples: [['granted']],
    });
  });
});
