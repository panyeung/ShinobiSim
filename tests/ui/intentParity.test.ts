import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { hashM6WorldState } from '../../src/simulation/core/m6State';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { openM6SaveStore } from '../../src/persistence/m6Store';
import type {
  UiCatalogEntry,
  UiCatalogRegisterInput,
  UiCatalogStore,
} from '../../src/persistence/uiCatalog';
import type { WorldLockPort } from '../../src/persistence/worldLock';
import { M6EngineService } from '../../src/workers/m6EngineService';
import { UiM6EngineService } from '../../src/workers/uiM6EngineService';
import type {
  UiM6ClientPort,
  UiM6ReadContext,
  UiM6ReadValue,
  UiM6Result,
} from '../../src/workers/uiM6EngineClient';
import type { M6AdvanceCommand, M6NonAdvanceCommand } from '../../src/workers/m6Protocol';
import { createM6UiPort, uiIntentCommandId, uiM6AdvanceCommandId } from '../../src/ui/adapters/m6';
import {
  createM9UiPort,
  uiAdvanceCommandId,
  uiM9IntentCommandId,
  type M9AdapterClientPort,
} from '../../src/ui/adapters/m9';
import { openM9SaveStore } from '../../src/persistence/m9Store';
import { M9EngineService } from '../../src/workers/m9EngineService';
import { UiM9EngineService } from '../../src/workers/uiM9EngineService';
import type { UiReadPreflightDto } from '../../src/workers/uiReadQueries';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import type { M9AdvanceCommand, M9NonAdvanceCommand } from '../../src/workers/m9Protocol';
import { createUiActions } from '../../src/ui/actions';
import type { UiIntent } from '../../src/ui/intents';
import { createUiStore } from '../../src/ui/store';

const NOW = () => 1_000;
const REGISTRY = createM6ContentRegistry();
const PROFESSION = 'shinobi-m5:profession-1';
const SEEDS = ['m11-a1-parity-1', 'm11-a1-parity-2'] as const;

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

function inProcessM6Client(ui: UiM6EngineService): UiM6ClientPort {
  let seq = 0;
  let disposed = false;
  const errorResult = (error: unknown): UiM6Result<never> => {
    const candidate = error as { code?: unknown; message?: unknown };
    return {
      ok: false,
      code: typeof candidate.code === 'string' ? candidate.code : 'ENGINE_ERROR',
      message: typeof candidate.message === 'string' ? candidate.message : String(error),
      dataStatus: 'unchanged',
    };
  };
  const run = async <T>(fn: () => Promise<unknown>): Promise<UiM6Result<T>> => {
    if (disposed) return { ok: false, code: 'CLIENT_CLOSED', message: 'closed', dataStatus: 'unknown' };
    try {
      return { ok: true, value: await fn() as T };
    } catch (error) {
      return errorResult(error);
    }
  };
  return {
    create(seed, professionId) {
      return run(() => ui.handle({
        type: 'create',
        seed,
        ...(professionId === undefined ? {} : { professionId }),
      }));
    },
    load(worldId) {
      return run(() => ui.handle({ type: 'load', worldId }));
    },
    listStored() {
      return run(() => ui.handle({ type: 'listStored' }));
    },
    migrateStored(sourceWorldId) {
      return run(() => ui.handle({ type: 'migrateStored', sourceWorldId }));
    },
    save() {
      return run(() => ui.handle({ type: 'save' }));
    },
    command(command: M6NonAdvanceCommand) {
      return run(() => ui.handle({ type: 'command', command }));
    },
    advance(command: M6AdvanceCommand, onProgress) {
      return run(() => ui.handle({ type: 'advance', command }, onProgress));
    },
    cancel(commandId) {
      return run(() => ui.handle({ type: 'cancel', commandId }));
    },
    query(query) {
      return run(() => ui.handle({ type: 'query', query }));
    },
    exportPortable(worldId) {
      return run(() => ui.handle({ type: 'export', worldId }));
    },
    importPortable(text) {
      return run(() => ui.handle({ type: 'importPortable', text }));
    },
    async read(kind, scope, payload, context: UiM6ReadContext): Promise<UiM6Result<UiM6ReadValue>> {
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
    async preflight(command, scope, context: UiM6ReadContext) {
      const result = await this.read('preflight', scope, { command }, context);
      if (!result.ok) return result;
      return {
        ok: true,
        value: result.value.value as {
          readonly revision: number;
          readonly status: 'allowed' | 'rejected';
          readonly code: string | null;
        },
      };
    },
    dispose() {
      disposed = true;
    },
  } as UiM6ClientPort;
}

function makeService(): { service: M6EngineService; store: ReturnType<typeof openM6SaveStore> } {
  const store = openM6SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  const service = new M6EngineService({ store, registry: REGISTRY, now: NOW });
  return { service, store };
}

const SET_SANDBOX: UiIntent = { kind: 'set_sandbox_settings', lifespanScaleBp: 9_000 };
const TRAINING: UiIntent = { kind: 'start_training', skillId: 'taijutsu' };

async function runDirect(seed: string) {
  const { service, store } = makeService();
  const created = await service.create(seed, PROFESSION) as M6WorldState;
  const actorId = created.politics.controlledCharacterId;
  expect(actorId).not.toBeNull();
  const scope = { engine: 'm6' as const, worldId: created.worldId, branchId: 'main' };
  let revision = created.revision;

  const sandbox: M6NonAdvanceCommand = {
    commandId: uiIntentCommandId(scope, revision, SET_SANDBOX),
    actorId: actorId!,
    expectedRevision: revision,
    kind: 'set_sandbox_settings',
    payload: { actingCharacterId: actorId!, lifespanScaleBp: 9_000 },
  } as M6NonAdvanceCommand;
  const sandboxResult = await service.execute(sandbox);
  expect(sandboxResult.status).toBe('applied');
  revision = sandboxResult.revision;

  const training: M6NonAdvanceCommand = {
    commandId: uiIntentCommandId(scope, revision, TRAINING),
    actorId: actorId!,
    expectedRevision: revision,
    kind: 'start_training',
    payload: { actingCharacterId: actorId!, skillId: 'taijutsu' },
  } as M6NonAdvanceCommand;
  const trainingResult = await service.execute(training);
  expect(trainingResult.status).toBe('applied');
  revision = trainingResult.revision;

  const advance = await service.advance({
    commandId: uiM6AdvanceCommandId(revision, 1),
    actorId: actorId!,
    expectedRevision: revision,
    kind: 'advance',
    payload: { months: 1, interruptionPolicy: 'important-events' },
  } as M6AdvanceCommand);
  expect(advance.status).toBe('applied');

  const source = await service.readPresentationSource();
  expect(source.status).toBe('ok');
  if (source.status !== 'ok') throw new Error('expected ok direct source');
  store.close();
  return {
    stateHash: hashM6WorldState(source.state),
    historyChecksum: hashCanonical(source.history),
    eventBytes: canonicalJson(source.history),
    historyLength: source.history.length,
    month: source.state.clock.monthIndex,
    revision: source.revision,
  };
}

async function runUi(seed: string) {
  const { service, store } = makeService();
  const ui = new UiM6EngineService({ service });
  const client = inProcessM6Client(ui);
  const port = createM6UiPort({
    client,
    catalog: new MemoryCatalog(),
    worldLock: ownedLock,
  });
  const uiStore = createUiStore();
  const actions = createUiActions({
    port,
    store: uiStore,
    navigate: () => undefined,
    prefsStorage: { read: () => null, write: () => undefined },
    now: NOW,
  });
  await actions.createWorld({ engine: 'm6', name: '对等测试', seed, professionId: PROFESSION });
  const session = uiStore.getSnapshot().session;
  expect(session.kind).toBe('m6');
  if (session.kind === 'none') throw new Error('expected active UI session');
  expect(session.capabilities).toEqual(['career-combat', 'civilization']);

  // Preflight must report allowed without changing state/history and without a store write.
  const before = await service.readPresentationSource();
  expect(before.status).toBe('ok');
  if (before.status !== 'ok') throw new Error('expected ok pre-change source');
  const hashBefore = hashM6WorldState(before.state);
  const historyBefore = canonicalJson(before.history);
  const preflight = await actions.preflight(SET_SANDBOX);
  expect(preflight.ok).toBe(true);
  if (preflight.ok) {
    expect(preflight.value.allowed).toBe(true);
    expect(preflight.value.revision).toBe(0);
  }
  const afterPreflight = await service.readPresentationSource();
  expect(afterPreflight.status).toBe('ok');
  if (afterPreflight.status === 'ok') {
    expect(hashM6WorldState(afterPreflight.state)).toBe(hashBefore);
    expect(canonicalJson(afterPreflight.history)).toBe(historyBefore);
  }
  expect(uiStore.getSnapshot().operation).toEqual({ status: 'idle' });

  const executed = await actions.execute(SET_SANDBOX);
  expect(executed.ok).toBe(true);
  const trained = await actions.execute(TRAINING);
  expect(trained.ok).toBe(true);
  await actions.advance(1);

  const snap = uiStore.getSnapshot();
  expect(snap.operation).toEqual({ status: 'idle' });
  expect(snap.session.kind).toBe('m6');
  if (snap.session.kind === 'none') throw new Error('expected active UI session after intent');

  const source = await service.readPresentationSource();
  expect(source.status).toBe('ok');
  if (source.status !== 'ok') throw new Error('expected ok UI source');
  const result = {
    stateHash: hashM6WorldState(source.state),
    historyChecksum: hashCanonical(source.history),
    eventBytes: canonicalJson(source.history),
    historyLength: source.history.length,
    month: snap.session.dashboard.month,
    revision: snap.session.revision,
  };
  await actions.dispose();
  await port.dispose();
  store.close();
  return result;
}

describe('A05 M6 intent parity: UI intent path equals direct M6 engine commands', () => {
  for (const seed of SEEDS) {
    it(`matches state hash, history checksum and event bytes for seed ${seed}`, { timeout: 180_000 }, async () => {
      const direct = await runDirect(seed);
      const ui = await runUi(seed);
      expect(ui.stateHash).toBe(direct.stateHash);
      expect(ui.historyChecksum).toBe(direct.historyChecksum);
      expect(ui.eventBytes).toBe(direct.eventBytes);
      expect(ui.historyLength).toBe(direct.historyLength);
      expect(ui.month).toBe(direct.month);
      expect(ui.revision).toBe(direct.revision);
    });
  }

  it('builds the same deterministic intent command id on both sides', () => {
    const scope = { engine: 'm6' as const, worldId: 'world_a', branchId: 'main' };
    expect(uiIntentCommandId(scope, 0, SET_SANDBOX)).toBe(uiIntentCommandId(scope, 0, { ...SET_SANDBOX }));
    expect(uiIntentCommandId(scope, 0, SET_SANDBOX)).not.toBe(uiIntentCommandId(scope, 1, SET_SANDBOX));
    expect(uiIntentCommandId(scope, 0, SET_SANDBOX)).not.toBe(uiIntentCommandId(scope, 0, TRAINING));
    expect(uiM6AdvanceCommandId(0, 1)).toBe('ui-adv-0-1');
  });
});

/* ------------------------------------------------------------------------- */
/* A05 M9 parity: UI intent path equals direct M9 engine commands            */
/* ------------------------------------------------------------------------- */

const M9_SEEDS = ['m11-a2-m9-parity-1', 'm11-a2-m9-parity-2'] as const;
const M9_BIRTH = {
  kind: 'create_birth',
  templateId: 'shinobi-m1:character-ren',
  locationId: 'shinobi-m1:location-river-crossing',
  biologicalParentIds: ['character_actor'],
  socialParentIds: [],
} as const satisfies UiIntent;

function inProcessM9Client(ui: UiM9EngineService): M9AdapterClientPort {
  let seq = 0;
  let disposed = false;
  let latestEpoch = 0;
  const run = async <T>(fn: () => Promise<unknown>): Promise<
    { ok: true; value: T } | { ok: false; code: string; message: string; dataStatus: 'unchanged' | 'unknown' }
  > => {
    if (disposed) return { ok: false, code: 'CLIENT_CLOSED', message: 'closed', dataStatus: 'unknown' };
    try {
      return { ok: true, value: await fn() as T };
    } catch (error) {
      const candidate = error as { code?: unknown; message?: unknown };
      return {
        ok: false,
        code: typeof candidate.code === 'string' ? candidate.code : 'ENGINE_ERROR',
        message: typeof candidate.message === 'string' ? candidate.message : String(error),
        dataStatus: 'unchanged',
      };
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
      if (context.epoch < latestEpoch) {
        return { ok: false, code: 'STALE', message: 'old epoch', dataStatus: 'unchanged' };
      }
      latestEpoch = context.epoch;
      const requestId = `m9-parity-${++seq}`;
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
      const requestId = `m9-parity-pf-${++seq}`;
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

function makeM9Service(): { service: M9EngineService; store: ReturnType<typeof openM9SaveStore> } {
  const store = openM9SaveStore({ indexedDB: new IDBFactory(), now: () => 1_000 });
  const service = new M9EngineService({ store, now: () => 1_000 });
  return { service, store };
}

async function runDirectM9(seed: string) {
  const { service, store } = makeM9Service();
  const created = await service.create(seed) as {
    worldId: string;
    revision: number;
    politics: { controlledCharacterId: string | null };
    characters: readonly { characterId: string; status: string }[];
  };
  const actorId = created.politics.controlledCharacterId;
  expect(actorId).not.toBeNull();
  const scope = { engine: 'm9' as const, worldId: created.worldId, branchId: 'main' };
  let revision = created.revision;

  const birthPayload: UiIntent = { ...M9_BIRTH, biologicalParentIds: [actorId!] };
  const birth: M9NonAdvanceCommand = {
    commandId: uiM9IntentCommandId(scope, revision, birthPayload),
    actorId: actorId!,
    expectedRevision: revision,
    kind: 'create_birth',
    payload: {
      templateId: 'shinobi-m1:character-ren',
      locationId: 'shinobi-m1:location-river-crossing',
      biologicalParentIds: [actorId!],
      socialParentIds: [],
    },
  } as unknown as M9NonAdvanceCommand;
  const birthResult = await service.execute(birth);
  expect(birthResult.status).toBe('applied');
  revision = birthResult.revision;

  const candidate = created.characters.find((entry) =>
    entry.status === 'living' && entry.characterId !== actorId);
  expect(candidate).toBeDefined();
  const selection: UiIntent = { kind: 'select_start_character', characterId: candidate!.characterId };
  const select: M9NonAdvanceCommand = {
    commandId: uiM9IntentCommandId(scope, revision, selection),
    actorId: 'player',
    kind: 'select_start_character',
    characterId: candidate!.characterId,
  } as unknown as M9NonAdvanceCommand;
  const selectResult = await service.execute(select);
  expect(selectResult.status).toBe('applied');
  revision = selectResult.revision;

  const advance = await service.advance({
    commandId: uiAdvanceCommandId(revision, 1),
    actorId: candidate!.characterId,
    expectedRevision: revision,
    kind: 'advance',
    payload: { months: 1, interruptionPolicy: 'important-events' },
  } as M9AdvanceCommand);
  expect(advance.status).toBe('applied');

  const source = await service.readPresentationSource();
  expect(source.status).toBe('ok');
  if (source.status !== 'ok') throw new Error('expected ok direct M9 source');
  store.close();
  return {
    stateHash: hashM9WorldState(source.state),
    historyChecksum: hashCanonical(source.history),
    eventBytes: canonicalJson(source.history),
    historyLength: source.history.length,
    month: source.state.clock.monthIndex,
    revision: source.revision,
    controlled: source.state.politics.controlledCharacterId,
  };
}

async function runUiM9(seed: string) {
  const { service, store } = makeM9Service();
  const ui = new UiM9EngineService({ service });
  const port = createM9UiPort({
    client: inProcessM9Client(ui),
    catalog: new MemoryCatalog(),
    worldLock: ownedLock,
  });
  const uiStore = createUiStore();
  const actions = createUiActions({
    port,
    store: uiStore,
    navigate: () => undefined,
    prefsStorage: { read: () => null, write: () => undefined },
    now: () => 1_000,
  });
  await actions.createWorld({ engine: 'm9', name: '对等测试', seed, professionId: null });
  const createdSession = uiStore.getSnapshot().session;
  expect(createdSession.kind).toBe('m9');
  if (createdSession.kind === 'none') throw new Error('expected active M9 UI session');
  const initialActor = createdSession.dashboard.controlledCharacterId;
  expect(initialActor).not.toBeNull();

  const before = await service.readPresentationSource();
  expect(before.status).toBe('ok');
  if (before.status !== 'ok') throw new Error('expected ok pre-change source');
  const birth = await actions.execute({ ...M9_BIRTH, biologicalParentIds: [initialActor!] });
  expect(birth.ok).toBe(true);
  if (!birth.ok) throw new Error(birth.message);
  const candidate = before.state.characters.find((entry) =>
    entry.status === 'living' && entry.characterId !== initialActor);
  expect(candidate).toBeDefined();
  const select = await actions.execute({ kind: 'select_start_character', characterId: candidate!.characterId });
  expect(select.ok).toBe(true);
  if (!select.ok) throw new Error(select.message);
  await actions.advance(1);

  const snap = uiStore.getSnapshot();
  expect(snap.operation).toEqual({ status: 'idle' });
  expect(snap.session.kind).toBe('m9');
  if (snap.session.kind === 'none') throw new Error('expected active UI session after intents');
  const source = await service.readPresentationSource();
  expect(source.status).toBe('ok');
  if (source.status !== 'ok') throw new Error('expected ok UI source');
  const result = {
    stateHash: hashM9WorldState(source.state),
    historyChecksum: hashCanonical(source.history),
    eventBytes: canonicalJson(source.history),
    historyLength: source.history.length,
    month: snap.session.dashboard.month,
    revision: snap.session.revision,
    controlled: snap.session.dashboard.controlledCharacterId,
  };
  await actions.dispose();
  await port.dispose();
  store.close();
  return result;
}

describe('A05 M9 intent parity: UI intent path equals direct M9 engine commands', () => {
  for (const seed of M9_SEEDS) {
    it(`matches state hash, history checksum and event bytes for seed ${seed}`, { timeout: 180_000 }, async () => {
      const direct = await runDirectM9(seed);
      const ui = await runUiM9(seed);
      expect(ui.stateHash).toBe(direct.stateHash);
      expect(ui.historyChecksum).toBe(direct.historyChecksum);
      expect(ui.eventBytes).toBe(direct.eventBytes);
      expect(ui.historyLength).toBe(direct.historyLength);
      expect(ui.month).toBe(direct.month);
      expect(ui.revision).toBe(direct.revision);
      expect(ui.controlled).toBe(direct.controlled);
    });
  }

  it('builds the same deterministic M9 intent command id on both sides', () => {
    const scope = { engine: 'm9' as const, worldId: 'world_a', branchId: 'main' };
    expect(uiM9IntentCommandId(scope, 0, M9_BIRTH)).toBe(uiM9IntentCommandId(scope, 0, { ...M9_BIRTH }));
    expect(uiM9IntentCommandId(scope, 0, M9_BIRTH)).not.toBe(uiM9IntentCommandId(scope, 1, M9_BIRTH));
    expect(uiAdvanceCommandId(0, 1)).toBe('ui-adv-0-1');
  });
});
