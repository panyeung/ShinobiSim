import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import type { M9WorldState } from '../../src/simulation/core/m9Types';
import { openM9SaveStore } from '../../src/persistence/m9Store';
import type {
  UiCatalogEntry,
  UiCatalogRegisterInput,
  UiCatalogStore,
} from '../../src/persistence/uiCatalog';
import type { WorldLockPort } from '../../src/persistence/worldLock';
import { M9EngineService } from '../../src/workers/m9EngineService';
import { UiM9EngineService } from '../../src/workers/uiM9EngineService';
import type { UiReadPreflightDto } from '../../src/workers/uiReadQueries';
import type { M9AdvanceCommand } from '../../src/workers/m9Protocol';
import {
  createM9UiPort,
  uiAdvanceCommandId,
  type M9AdapterClientPort,
} from '../../src/ui/adapters/m9';
import { createUiActions } from '../../src/ui/actions';
import { createUiStore } from '../../src/ui/store';

const NOW = () => 1_000;
const SEEDS = ['m10-ui-standard-1', 'm10-ui-standard-2'] as const;
const MONTHS = [0, 1, 3] as const;

class MemoryCatalog implements UiCatalogStore {
  private readonly entries = new Map<string, UiCatalogEntry>();

  async list(): Promise<readonly UiCatalogEntry[]> {
    return [...this.entries.values()];
  }

  async register(input: UiCatalogRegisterInput): Promise<UiCatalogEntry> {
    const entry: UiCatalogEntry = {
      key: `${input.engine}/${input.worldId}/${input.branchId}`,
      engine: input.engine,
      worldId: input.worldId,
      branchId: input.branchId,
      label: input.label,
      lastOpenedAt: input.lastOpenedAt,
      lastSavedAt: input.lastSavedAt,
      uiFormat: 1,
    };
    this.entries.set(entry.key, entry);
    return entry;
  }

  async remove(key: string): Promise<void> {
    this.entries.delete(key);
  }

  close(): void {
    // no-op
  }
}

const ownedLock: WorldLockPort = {
  async acquire() {
    return 'owned';
  },
  release(): void {
    // no-op
  },
};

function inProcessClient(ui: UiM9EngineService): M9AdapterClientPort {
  let seq = 0;
  let disposed = false;
  const errorResult = (error: unknown): { ok: false; code: string; message: string; dataStatus: 'unchanged' } => {
    const candidate = error as { code?: unknown; message?: unknown };
    return {
      ok: false,
      code: typeof candidate.code === 'string' ? candidate.code : 'ENGINE_ERROR',
      message: typeof candidate.message === 'string' ? candidate.message : String(error),
      dataStatus: 'unchanged',
    };
  };
  const run = async <T>(fn: () => Promise<unknown>): Promise<
    { ok: true; value: T } | { ok: false; code: string; message: string; dataStatus: 'unchanged' | 'unknown' }
  > => {
    if (disposed) return { ok: false, code: 'CLIENT_CLOSED', message: 'closed', dataStatus: 'unknown' };
    try {
      return { ok: true, value: await fn() as T };
    } catch (error) {
      return errorResult(error);
    }
  };
  return {
    createWorld(request, onProgress) {
      return run(() => ui.handle({ type: 'create', ...request }, onProgress as never));
    },
    load(worldId, branchId) {
      return run(() => ui.handle({ type: 'load', worldId, branchId }));
    },
    save() {
      return run(() => ui.handle({ type: 'save' }));
    },
    advance(command, onProgress) {
      return run(() => ui.handle({ type: 'advance', command }, onProgress as never));
    },
    cancel(commandId) {
      return run(() => ui.handle({ type: 'cancel', commandId }));
    },
    command(command) {
      return run(() => ui.handle({ type: 'command', command }));
    },
    query(query) {
      return run(() => ui.handle({ type: 'query', query }));
    },
    exportPortable(worldId, branchId) {
      return run(() => ui.handle({ type: 'export', worldId, branchId }));
    },
    importPortable(base64) {
      return run(() => ui.handle({ type: 'importPortable', base64 }));
    },
    createSnapshot(input) {
      return run(() => ui.handle({ type: 'createSnapshot', ...input }));
    },
    listSnapshots(input) {
      return run(() => ui.handle({ type: 'listSnapshots', ...input }));
    },
    deleteSnapshot(input) {
      return run(() => ui.handle({ type: 'deleteSnapshot', ...input }));
    },
    restoreSnapshot(input) {
      return run(() => ui.handle({ type: 'restoreSnapshot', ...input }));
    },
    createBranch(input) {
      return run(() => ui.handle({ type: 'createBranch', ...input }));
    },
    listBranches(worldId) {
      return run(() => ui.handle({ type: 'listBranches', worldId }));
    },
    renameBranch(input) {
      return run(() => ui.handle({ type: 'renameBranch', ...input }));
    },
    deleteBranch(input) {
      return run(() => ui.handle({ type: 'deleteBranch', ...input }));
    },
    validateMod(base64) {
      return run(() => ui.handle({ type: 'validateMod', base64 }));
    },
    installMod(base64, fileName) {
      return run(() => ui.handle({
        type: 'installMod',
        base64,
        ...(fileName === undefined ? {} : { fileName }),
      }));
    },
    listMods() {
      return run(() => ui.handle({ type: 'listMods' }));
    },
    removeMod(modId) {
      return run(() => ui.handle({ type: 'removeMod', modId }));
    },
    setModEnabled(modId, enabled) {
      return run(() => ui.handle({ type: 'setModEnabled', modId, enabled }));
    },
    exportMod(modId) {
      return run(() => ui.handle({ type: 'exportMod', modId }));
    },
    listScenarios() {
      return run(() => ui.handle({ type: 'listScenarios' }));
    },
    async read(kind, scope, payload, context) {
      if (disposed) return { ok: false, code: 'CLIENT_CLOSED', message: 'closed', dataStatus: 'unknown' };
      const requestId = `parity-${++seq}`;
      const response = await ui.handleUiRead({
        protocol: 'ui.read.v1',
        requestId,
        scope,
        kind,
        ...(kind === 'dashboard' || kind === 'world' ? {} : { payload }),
      });
      if (!response.ok) {
        return { ok: false, code: response.error.code, message: response.error.message, dataStatus: 'unchanged' };
      }
      if (response.revision < context.revision) {
        return { ok: false, code: 'STALE', message: 'old revision', dataStatus: 'unchanged' };
      }
      return {
        ok: true,
        value: {
          requestId,
          kind: response.kind,
          scope: response.scope,
          revision: response.revision,
          value: response.value,
        },
      };
    },
    async preflight(command, scope, context) {
      const requestId = `parity-pf-${++seq}`;
      const response = await ui.handleUiRead({
        protocol: 'ui.read.v1',
        requestId,
        scope,
        kind: 'preflight',
        payload: { command },
      });
      if (!response.ok) {
        return { ok: false, code: response.error.code, message: response.error.message, dataStatus: 'unchanged' };
      }
      if (response.revision < context.revision) {
        return { ok: false, code: 'STALE', message: 'old revision', dataStatus: 'unchanged' };
      }
      return { ok: true, value: response.value as UiReadPreflightDto };
    },
    dispose() {
      disposed = true;
    },
  };
}

function makeService(): { service: M9EngineService; store: ReturnType<typeof openM9SaveStore> } {
  const store = openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  const service = new M9EngineService({ store, now: NOW });
  return { service, store };
}

function directAdvanceCommand(
  actorId: string,
  expectedRevision: number,
  months: number,
): M9AdvanceCommand {
  return {
    commandId: uiAdvanceCommandId(expectedRevision, months),
    actorId,
    expectedRevision,
    kind: 'advance',
    // G3 / design §5.2: both engines advance with `important-events`.
    payload: { months, interruptionPolicy: 'important-events' },
  } as M9AdvanceCommand;
}

async function runDirect(seed: string, months: number) {
  const { service, store } = makeService();
  const created = await service.create(seed) as M9WorldState;
  expect('worldId' in created).toBe(true);
  if (months > 0) {
    const actorId = created.politics.controlledCharacterId;
    expect(actorId).not.toBeNull();
    const outcome = await service.advance(
      directAdvanceCommand(actorId!, created.revision, months),
    );
    expect(outcome.status).toBe('applied');
  }
  const source = await service.readPresentationSource();
  expect(source.status).toBe('ok');
  if (source.status !== 'ok') throw new Error('expected ok direct source');
  store.close();
  return {
    stateHash: hashM9WorldState(source.state),
    historyChecksum: hashCanonical(source.history),
    eventBytes: canonicalJson(source.history),
    historyLength: source.history.length,
  };
}

async function runUi(seed: string, months: number) {
  const { service, store } = makeService();
  const ui = new UiM9EngineService({ service });
  const client = inProcessClient(ui);
  const port = createM9UiPort({
    client,
    catalog: new MemoryCatalog(),
    worldLock: ownedLock,
  });
  const uiStore = createUiStore();
  const navigations: string[] = [];
  const actions = createUiActions({
    port,
    store: uiStore,
    navigate: (hash) => navigations.push(hash),
    prefsStorage: {
      read: () => null,
      write: () => undefined,
    },
    now: () => 1_000,
  });
  await actions.createWorld({ engine: 'm9', name: '对等测试', seed, professionId: null });
  const createdSession = uiStore.getSnapshot().session;
  expect(createdSession.kind).toBe('m9');
  if (months > 0) {
    await actions.advance(months);
  }
  const snap = uiStore.getSnapshot();
  expect(snap.operation).toEqual({ status: 'idle' });
  expect(snap.session.kind).toBe('m9');
  if (snap.session.kind === 'none') throw new Error('expected active UI session');

  const source = await service.readPresentationSource();
  expect(source.status).toBe('ok');
  if (source.status !== 'ok') throw new Error('expected ok UI source');
  const monthsResult = {
    stateHash: hashM9WorldState(source.state),
    historyChecksum: hashCanonical(source.history),
    eventBytes: canonicalJson(source.history),
    historyLength: source.history.length,
    uiMonth: snap.session.dashboard.month,
    navigations: navigations.length,
  };
  await actions.dispose();
  await port.dispose();
  store.close();
  return monthsResult;
}

describe('adapter parity (S1-05): UI action path equals direct M9 engine commands', () => {
  // Fixed command ids: uiAdvanceCommandId(expectedRevision, months) = `ui-adv-${revision}-${months}`.
  it('uses a fixed deterministic command id helper', () => {
    expect(uiAdvanceCommandId(0, 0)).toBe('ui-adv-0-0');
    expect(uiAdvanceCommandId(0, 1)).toBe('ui-adv-0-1');
    expect(uiAdvanceCommandId(3, 12)).toBe('ui-adv-3-12');
  });

  for (const seed of SEEDS) {
    for (const months of MONTHS) {
      it(`matches state hash, history checksum and event bytes for seed ${seed} months ${months}`, { timeout: 180_000 }, async () => {
        const direct = await runDirect(seed, months);
        const ui = await runUi(seed, months);

        expect(ui.stateHash).toBe(direct.stateHash);
        expect(ui.historyChecksum).toBe(direct.historyChecksum);
        expect(ui.eventBytes).toBe(direct.eventBytes);
        expect(ui.historyLength).toBe(direct.historyLength);
        expect(ui.uiMonth).toBe(months);
        // Home navigation lands once; create+advance do not duplicate trips.
        expect(ui.navigations).toBe(1);
      });
    }
  }
});
