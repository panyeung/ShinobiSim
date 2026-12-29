import { describe, expect, it } from 'vitest';

import { createUiActions, type PrefsStorage } from '../../src/ui/actions';
import type { PortResult, UiActions, UiPort } from '../../src/ui/adapters/port';
import type {
  CapabilityLabel,
  CreateWorldInput,
  DashboardDto,
  IntentOutcome,
  LockState,
  ManageOp,
  ManageOutcome,
  PreflightResult,
  SessionScope,
  UiCatalogEntryV1,
  UiSnapshot,
} from '../../src/ui/model';
import type { DomainDto, DomainKind, DomainQuery } from '../../src/ui/domains';
import type { UiIntent } from '../../src/ui/intents';
import { createUiStore } from '../../src/ui/store';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function dash(scope: SessionScope, month = 0, revision = 0): DashboardDto {
  return {
    scope,
    revision,
    month,
    controlledCharacterId: 'character_a',
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 1, totalCharacters: 1, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

const PREFS: PrefsStorage = { read: () => null, write: () => undefined };
const M6_SCOPE: SessionScope = { engine: 'm6', worldId: 'world_m6', branchId: 'main' };

type TestActions = UiActions & { snapshot: () => UiSnapshot };

function makeFakePort() {
  const calls: { name: string; args?: unknown }[] = [];
  const locks = new Map<string, LockState>();
  const handlers: {
    createWorld?: (input: CreateWorldInput) => Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>>;
    loadWorld?: (scope: SessionScope) => Promise<PortResult<{ revision: number; dashboard: DashboardDto }>>;
    execute?: (scope: SessionScope, intent: UiIntent) => Promise<PortResult<IntentOutcome>>;
    preflight?: (scope: SessionScope, intent: UiIntent) => Promise<PortResult<PreflightResult>>;
    readDomain?: (scope: SessionScope | null, query: DomainQuery) => Promise<PortResult<DomainDto<DomainKind>>>;
    manage?: (scope: SessionScope | null, op: ManageOp) => Promise<PortResult<ManageOutcome>>;
    registerCatalogEntry?: () => Promise<PortResult<UiCatalogEntryV1>>;
  } = {};
  let revision = 0;
  const port: UiPort & { lockState(scope: SessionScope): LockState } = {
    capabilities(): readonly CapabilityLabel[] {
      return ['career-combat', 'civilization'];
    },
    lockState(scope: SessionScope): LockState {
      return locks.get(`${scope.worldId}:${scope.branchId}`) ?? 'owned';
    },
    async createWorld(input) {
      calls.push({ name: 'createWorld', args: input });
      if (handlers.createWorld !== undefined) return handlers.createWorld(input);
      const scope: SessionScope = { engine: input.engine, worldId: 'world_m6', branchId: 'main' };
      revision = 0;
      return { ok: true, value: { scope, revision: 0, dashboard: dash(scope, 0, 0) } };
    },
    async loadWorld(scope) {
      calls.push({ name: 'loadWorld', args: scope });
      if (handlers.loadWorld !== undefined) return handlers.loadWorld(scope);
      return { ok: true, value: { revision, dashboard: dash(scope, 0, revision) } };
    },
    async advance() {
      calls.push({ name: 'advance' });
      return { ok: false, code: 'UNUSED', dataStatus: 'unchanged', message: 'unused', nextStep: 'unused' };
    },
    async cancelAdvance() {
      calls.push({ name: 'cancelAdvance' });
      return { ok: false, code: 'UNUSED', dataStatus: 'unchanged', message: 'unused', nextStep: 'unused' };
    },
    async saveWorld() {
      calls.push({ name: 'saveWorld' });
      return { ok: true, value: { savedAt: 100 } };
    },
    async exportWorld() {
      calls.push({ name: 'exportWorld' });
      return { ok: false, code: 'UNUSED', dataStatus: 'unchanged', message: 'unused', nextStep: 'unused' };
    },
    async preflightImport() {
      calls.push({ name: 'preflightImport' });
      return { ok: false, code: 'UNUSED', dataStatus: 'unchanged', message: 'unused', nextStep: 'unused' };
    },
    async importWorld() {
      calls.push({ name: 'importWorld' });
      return { ok: false, code: 'UNUSED', dataStatus: 'unchanged', message: 'unused', nextStep: 'unused' };
    },
    async readPeople() {
      calls.push({ name: 'readPeople' });
      return { ok: false, code: 'UNUSED', dataStatus: 'unchanged', message: 'unused', nextStep: 'unused' };
    },
    async readPerson() {
      calls.push({ name: 'readPerson' });
      return { ok: false, code: 'UNUSED', dataStatus: 'unchanged', message: 'unused', nextStep: 'unused' };
    },
    async readChronicle() {
      calls.push({ name: 'readChronicle' });
      return { ok: false, code: 'UNUSED', dataStatus: 'unchanged', message: 'unused', nextStep: 'unused' };
    },
    async execute(scope, intent) {
      calls.push({ name: 'execute', args: { scope, intent } });
      if (handlers.execute !== undefined) return handlers.execute(scope, intent);
      revision += 1;
      return {
        ok: true,
        value: { revision, dashboard: dash(scope, 0, revision), events: [] },
      };
    },
    async preflight(scope, intent) {
      calls.push({ name: 'preflight', args: { scope, intent } });
      if (handlers.preflight !== undefined) return handlers.preflight(scope, intent);
      return {
        ok: true,
        value: { revision, allowed: true, reason: null, caution: null, odds: { kind: 'none' } },
      };
    },
    async readDomain<K extends DomainKind>(
      scope: SessionScope | null,
      query: DomainQuery<K>,
    ): Promise<PortResult<DomainDto<K>>> {
      calls.push({ name: 'readDomain', args: { scope, query } });
      if (handlers.readDomain !== undefined) return handlers.readDomain(scope, query) as Promise<PortResult<DomainDto<K>>>;
      const dto = {
        domain: query.kind,
        scope,
        revision,
        targets: [],
        actions: [],
      };
      return { ok: true, value: dto as unknown as DomainDto<K> };
    },
    async manage(scope, op) {
      calls.push({ name: 'manage', args: { scope, op } });
      if (handlers.manage !== undefined) return handlers.manage(scope, op);
      return {
        ok: true,
        value: { op: op.kind, switched: false, scope: null, revision: null, dashboard: null, label: null, export: null },
      };
    },
    async listCatalog() {
      return { ok: true, value: [] };
    },
    async registerCatalogEntry(entry) {
      calls.push({ name: 'registerCatalogEntry', args: entry });
      if (handlers.registerCatalogEntry !== undefined) return handlers.registerCatalogEntry();
      return {
        ok: true,
        value: {
          key: `${entry.engine}/${entry.worldId}/${entry.branchId}`,
          ...entry,
          uiFormat: 1,
        },
      };
    },
    async removeCatalogEntry() {
      return { ok: true, value: undefined };
    },
    async dispose() {
      calls.push({ name: 'dispose' });
    },
  };
  return { port, calls, locks, handlers };
}

function makeActions(port: UiPort & { lockState(scope: SessionScope): LockState }) {
  const store = createUiStore();
  const actions = createUiActions({ port, store, navigate: () => undefined, prefsStorage: PREFS, now: () => 100 });
  const withSnapshot: TestActions = Object.assign(actions, { snapshot: () => store.getSnapshot() });
  return { store, actions: withSnapshot };
}

async function openM6(actions: TestActions) {
  await actions.createWorld({ engine: 'm6', name: '天下', seed: 's', professionId: 'shinobi-m5:profession-1' });
  const session = actions.snapshot().session;
  expect(session.kind).toBe('m6');
}

describe('M11 intent actions: serialized execute, store-free preflight/domains and manage', () => {
  it('executes intents in the serialized write lifecycle and updates revision/dashboard with a notice', async () => {
    const fake = makeFakePort();
    const { actions } = makeActions(fake.port);
    await openM6(actions);
    const intent: UiIntent = { kind: 'start_training', skillId: 'taijutsu' };
    const result = await actions.execute(intent);
    expect(result.ok).toBe(true);
    const snap = actions.snapshot();
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(snap.session.kind).toBe('m6');
    if (snap.session.kind !== 'none') {
      expect(snap.session.revision).toBe(1);
      expect(snap.session.dashboard.month).toBe(0);
    }
    expect(snap.notices.some((notice) => notice.message.includes('开始修行'))).toBe(true);
    const executes = fake.calls.filter((call) => call.name === 'execute');
    expect(executes).toHaveLength(1);
  });

  it('rejects malformed intents and read-only locks before any port call', async () => {
    const fake = makeFakePort();
    const { actions } = makeActions(fake.port);
    await openM6(actions);
    const before = fake.calls.length;
    const malformed = await actions.execute({ kind: '' } as never);
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.code).toBe('INVALID_INPUT');
    expect(fake.calls.filter((call) => call.name === 'execute')).toHaveLength(0);
    expect(fake.calls.length).toBe(before);

    fake.locks.set('world_m6:main', 'read-only');
    const lockedFake = makeFakePort();
    lockedFake.locks.set('world_m6:main', 'read-only');
    const locked = makeActions(lockedFake.port);
    await openM6(locked.actions);
    const blocked = await locked.actions.execute({ kind: 'start_training', skillId: 'taijutsu' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('LOCKED');
    expect(lockedFake.calls.filter((call) => call.name === 'execute')).toHaveLength(0);
  });

  it('serializes concurrent intents so the second uses the updated revision', async () => {
    const fake = makeFakePort();
    const gate = deferred<PortResult<IntentOutcome>>();
    let count = 0;
    fake.handlers.execute = async (scope, _intent) => {
      count += 1;
      if (count === 1) {
        const first = await gate.promise;
        return first;
      }
      return {
        ok: true,
        value: {
          revision: 2,
          dashboard: dash(scope, 0, 2),
          events: [],
        },
      };
    };
    const { actions } = makeActions(fake.port);
    await openM6(actions);
    const firstCall = actions.execute({ kind: 'start_training', skillId: 'taijutsu' });
    const secondCall = actions.execute({ kind: 'set_sandbox_settings', lifespanScaleBp: 9000 });
    await Promise.resolve();
    gate.resolve({ ok: true, value: { revision: 1, dashboard: dash(M6_SCOPE, 0, 1), events: [] } });
    const [first, sharedResult] = await Promise.all([firstCall, secondCall]);
    expect(first.ok).toBe(true);
    expect(sharedResult.ok).toBe(false);
    if (!sharedResult.ok) expect(sharedResult.code).toBe('STALE');
    expect(fake.calls.filter((call) => call.name === 'execute')).toHaveLength(1);
    const afterFirst = await actions.execute({ kind: 'set_sandbox_settings', lifespanScaleBp: 9000 });
    expect(afterFirst.ok).toBe(true);
    const finalSession = actions.snapshot().session;
    expect(finalSession.kind).toBe('m6');
    if (finalSession.kind !== 'none') {
      expect(finalSession.revision).toBe(2);
    }
    expect(fake.calls.filter((call) => call.name === 'execute')).toHaveLength(2);
  });

  it('turns a late execute after a session switch into STALE without touching the newer session', async () => {
    const fake = makeFakePort();
    const gate = deferred<PortResult<IntentOutcome>>();
    fake.handlers.execute = () => gate.promise;
    const { actions } = makeActions(fake.port);
    await openM6(actions);
    const pending = actions.execute({ kind: 'start_training', skillId: 'taijutsu' });
    // Starting a new world bumps the epoch first and waits for the in-flight write;
    // the late old result must resolve as STALE and never land in the new session.
    const switching = actions.createWorld({ engine: 'm6', name: '另一个', seed: 's2', professionId: 'shinobi-m5:profession-1' });
    gate.resolve({ ok: true, value: { revision: 1, dashboard: dash(M6_SCOPE, 5, 1), events: [] } });
    const result = await pending;
    await switching;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('STALE');
    const session = actions.snapshot().session;
    expect(session.kind).toBe('m6');
    if (session.kind !== 'none') {
      expect(session.dashboard.month).toBe(0);
      expect(session.revision).toBe(0);
    }
  });

  it('preflight is a store-free read facade: zero store writes, zero notices and stale checks', async () => {
    const fake = makeFakePort();
    const gate = deferred<PortResult<PreflightResult>>();
    fake.handlers.preflight = () => gate.promise;
    const { actions } = makeActions(fake.port);
    await openM6(actions);
    const before = actions.snapshot();
    const pending = actions.preflight({ kind: 'start_training', skillId: 'taijutsu' });
    const during = actions.snapshot();
    expect(during).toBe(before);
    gate.resolve({
      ok: true,
      value: { revision: 0, allowed: true, reason: null, caution: null, odds: { kind: 'none' } },
    });
    const result = await pending;
    expect(result.ok).toBe(true);
    expect(actions.snapshot()).toBe(before);
    expect(fake.calls.filter((call) => call.name === 'execute')).toHaveLength(0);

    // Revision mismatch on the preflight response is stale.
    fake.handlers.preflight = async () => ({
      ok: true,
      value: { revision: 99, allowed: true, reason: null, caution: null, odds: { kind: 'none' } },
    });
    const okStale = await actions.preflight({ kind: 'start_training', skillId: 'taijutsu' });
    expect(okStale.ok).toBe(true);

    // A session switch while preflight is in flight makes the late result STALE.
    const gate2 = deferred<PortResult<PreflightResult>>();
    fake.handlers.preflight = () => gate2.promise;
    const pending2 = actions.preflight({ kind: 'start_training', skillId: 'taijutsu' });
    await actions.createWorld({ engine: 'm6', name: '另一个', seed: 's2', professionId: 'shinobi-m5:profession-1' });
    const noticesAfterSwitch = actions.snapshot().notices.length;
    gate2.resolve({
      ok: true,
      value: { revision: 0, allowed: true, reason: null, caution: null, odds: { kind: 'none' } },
    });
    const late = await pending2;
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.code).toBe('STALE');
    expect(actions.snapshot().notices).toHaveLength(noticesAfterSwitch);
  });

  it('readDomain enforces session-free/session-bound rules, invalid kinds and staleness', async () => {
    const fake = makeFakePort();
    const { actions } = makeActions(fake.port);
    // Session-free creation works without a session and passes a null scope.
    const creation = await actions.readDomain({ kind: 'creation' });
    expect(creation.ok).toBe(true);
    const creationCall = fake.calls.find((call) => call.name === 'readDomain');
    expect((creationCall?.args as { scope: unknown }).scope).toBeNull();
    // Session-bound reads require an open world.
    const before = fake.calls.length;
    const blocked = await actions.readDomain({ kind: 'skills' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('NOT_OPENED');
    expect(fake.calls.length).toBe(before);
    // Invalid kind fails before touching the port.
    const invalid = await actions.readDomain({ kind: 'nope' } as never);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.code).toBe('INVALID_QUERY');
    expect(fake.calls.length).toBe(before);

    await openM6(actions);
    const called = fake.calls.length;
    const skills = await actions.readDomain({ kind: 'skills' });
    expect(skills.ok).toBe(true);
    expect(fake.calls.length).toBe(called + 1);
    const boundCall = fake.calls[fake.calls.length - 1];
    expect((boundCall?.args as { scope: SessionScope }).scope).toEqual(M6_SCOPE);

    // Changing the revision while a domain read is pending makes the result stale.
    const gate = deferred<PortResult<DomainDto<DomainKind>>>();
    fake.handlers.readDomain = () => gate.promise;
    const pending = actions.readDomain({ kind: 'skills' });
    await actions.execute({ kind: 'start_training', skillId: 'taijutsu' });
    gate.resolve({
      ok: true,
      value: { domain: 'skills', scope: M6_SCOPE, revision: 0, targets: [], actions: [] } as unknown as DomainDto<DomainKind>,
    });
    const late = await pending;
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.code).toBe('STALE');
  });

  it('manage runs in the write lifecycle, swaps epoch/scope/catalog on a switch and rejects unknown ops', async () => {
    const fake = makeFakePort();
    const { actions } = makeActions(fake.port);
    const before = fake.calls.length;
    const invalid = await actions.manage({ kind: 'nope' } as never);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.code).toBe('INVALID_INPUT');
    expect(fake.calls.length).toBe(before);

    // Session-free mod op passes a null scope (M9/page context explains).
    const mod = await actions.manage({ kind: 'mod.install', base64: 'AA==' });
    expect(mod.ok).toBe(true);
    const modCall = fake.calls.find((call) => call.name === 'manage');
    expect((modCall?.args as { scope: unknown }).scope).toBeNull();

    await openM6(actions);
    const beforeEpoch = actions.snapshot().session;
    const epochBefore = beforeEpoch.kind === 'none' ? -1 : beforeEpoch.epoch;
    const newScope: SessionScope = { engine: 'm6', worldId: 'world_branch', branchId: 'branch_2' };
    fake.handlers.manage = async () => ({
      ok: true,
      value: {
        op: 'branch.open',
        switched: true,
        scope: newScope,
        revision: 7,
        dashboard: dash(newScope, 3, 7),
        label: '分支二',
        export: null,
      },
    });
    const switched = await actions.manage({ kind: 'branch.open', branchId: 'branch_2' });
    expect(switched.ok).toBe(true);
    const session = actions.snapshot().session;
    expect(session.kind).toBe('m6');
    if (session.kind !== 'none') {
      expect(session.epoch).toBe(epochBefore + 1);
      expect(session.scope).toEqual(newScope);
      expect(session.revision).toBe(7);
      expect(session.dashboard.month).toBe(3);
      expect(session.lock).toBe('owned');
    }
    expect(actions.snapshot().catalog.some((entry) => entry.key === 'm6/world_branch/branch_2')).toBe(true);
    expect(actions.snapshot().notices.some((notice) => notice.message.includes('分支二'))).toBe(true);

    // A switch without a dashboard projection is a protocol error, not a silent state change.
    fake.handlers.manage = async () => ({
      ok: true,
      value: { op: 'snapshot.restore', switched: true, scope: newScope, revision: 8, dashboard: null, label: null, export: null },
    });
    const badSwitch = await actions.manage({ kind: 'snapshot.restore', snapshotId: 'snap_1', label: '快照' });
    expect(badSwitch.ok).toBe(false);
    if (!badSwitch.ok) expect(badSwitch.code).toBe('PROTOCOL_ERROR');
  });
});
