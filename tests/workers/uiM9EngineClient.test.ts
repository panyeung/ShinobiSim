import { describe, expect, it } from 'vitest';

import { M9EngineClient } from '../../src/workers/m9EngineClient';
import {
  UiM9EngineClient,
  createUiM9EngineClient,
  type UiM9WorkerLike,
} from '../../src/workers/uiM9EngineClient';
import { UI_READ_PROTOCOL } from '../../src/workers/uiReadProtocol';

type MessageListener = (event: { readonly data: unknown }) => void;
type ErrorListener = (event: { readonly message?: string }) => void;

class FakeWorker implements UiM9WorkerLike {
  readonly posted: unknown[] = [];
  terminated = 0;
  private readonly messageListeners = new Set<MessageListener>();
  private readonly errorListeners = new Set<ErrorListener>();

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  addEventListener(type: 'message' | 'error', listener: MessageListener | ErrorListener): void {
    if (type === 'message') this.messageListeners.add(listener as MessageListener);
    else this.errorListeners.add(listener as ErrorListener);
  }

  removeEventListener(type: 'message' | 'error', listener: MessageListener | ErrorListener): void {
    if (type === 'message') this.messageListeners.delete(listener as MessageListener);
    else this.errorListeners.delete(listener as ErrorListener);
  }

  terminate(): void {
    this.terminated += 1;
  }

  emitMessage(data: unknown): void {
    for (const listener of [...this.messageListeners]) listener({ data });
  }

  emitError(message?: string): void {
    for (const listener of [...this.errorListeners]) listener({ message });
  }
}

const SCOPE = { engine: 'm9' as const, worldId: 'world_a', branchId: 'main' };

function postedRequestAt(worker: FakeWorker, index: number): Record<string, unknown> {
  const value = worker.posted[index];
  if (typeof value !== 'object' || value === null) throw new Error('posted message is not an object');
  return value as Record<string, unknown>;
}

describe('uiM9EngineClient typed transport', () => {
  it('wraps native M9 operations and echoes request ids', async () => {
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const pending = client.load('world_a', 'main');
    expect(worker.posted).toHaveLength(1);
    const request = postedRequestAt(worker, 0);
    expect(request.operation).toEqual({ type: 'load', worldId: 'world_a', branchId: 'main' });
    expect(typeof request.requestId).toBe('string');
    worker.emitMessage({ requestId: request.requestId, ok: true, value: { revision: 4 } });
    await expect(pending).resolves.toEqual({ ok: true, value: { revision: 4 } });

    const bad = await client.load('', 'main');
    expect(bad.ok).toBe(false);
    if (bad.ok) throw new Error('expected failure');
    expect(bad.code).toBe('PROTOCOL_ERROR');
    expect(bad.dataStatus).toBe('unchanged');
    client.dispose();
  });

  it('sends ui.read.v1 requests with scope and echoes requestId, scope and revision', async () => {
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const pending = client.read('dashboard', SCOPE, undefined, { epoch: 1, revision: 0 });
    expect(worker.posted).toHaveLength(1);
    const request = postedRequestAt(worker, 0);
    expect(request).toMatchObject({
      protocol: UI_READ_PROTOCOL,
      scope: SCOPE,
      kind: 'dashboard',
    });
    expect('payload' in request).toBe(false);
    const requestId = request.requestId as string;
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId,
      ok: true,
      kind: 'dashboard',
      scope: SCOPE,
      revision: 2,
      value: { month: 2, revision: 2 },
    });
    const result = await pending;
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    expect(result.value).toMatchObject({
      requestId,
      scope: SCOPE,
      revision: 2,
      kind: 'dashboard',
      value: { month: 2, revision: 2 },
    });
  });

  it('sends preflight over ui.read.v1 and resolves the D61 wire value', async () => {
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const command = {
      commandId: 'cmd-pf-1',
      actorId: 'character_0001',
      expectedRevision: 0,
      kind: 'explore_ruin',
      payload: { actingCharacterId: 'character_0001', ruinId: 'ruin_1', approach: 'cautious' },
    };
    const pending = client.preflight(command, SCOPE, { epoch: 1, revision: 0 });
    expect(worker.posted).toHaveLength(1);
    const request = postedRequestAt(worker, 0);
    expect(request).toMatchObject({
      protocol: UI_READ_PROTOCOL,
      scope: SCOPE,
      kind: 'preflight',
      payload: { command },
    });
    const value = {
      revision: 0,
      status: 'allowed',
      code: null,
      caution: 'ARTIFACT_HOLDER_CAP',
      odds: {
        kind: 'outcomes',
        outcomes: [
          { outcome: 'loot', chanceBP: 5_000 },
          { outcome: 'lore', chanceBP: 0 },
          { outcome: 'open', chanceBP: 1_000 },
          { outcome: 'ward_strike', chanceBP: 4_000 },
        ],
      },
    };
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId: request.requestId,
      ok: true,
      kind: 'preflight',
      scope: SCOPE,
      revision: 0,
      value,
    });
    const result = await pending;
    expect(result).toEqual({ ok: true, value });
    client.dispose();
  });

  it('maps ui.read.v1 error responses to typed failures without throwing', async () => {
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const pending = client.read('people', SCOPE, { page: 0, pageSize: 20 }, { epoch: 1, revision: 1 });
    const requestId = postedRequestAt(worker, 0).requestId as string;
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId,
      ok: false,
      error: { code: 'NO_WORLD', message: '尚未打开世界' },
    });
    const result = await pending;
    expect(result).toMatchObject({ ok: false, code: 'NO_WORLD', dataStatus: 'unchanged', message: '尚未打开世界' });
    client.dispose();
  });

  it('deduplicates concurrent reads by scope+epoch+revision+kind+payload and suppresses stale responses', async () => {
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const first = client.read('people', SCOPE, { page: 0, pageSize: 20 }, { epoch: 1, revision: 2 });
    const duplicate = client.read('people', SCOPE, { page: 0, pageSize: 20 }, { epoch: 1, revision: 2 });
    expect(worker.posted).toHaveLength(1);
    const requestId = postedRequestAt(worker, 0).requestId as string;
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId,
      ok: true,
      kind: 'people',
      scope: SCOPE,
      revision: 2,
      value: { total: 0, items: [] },
    });
    const [a, b] = await Promise.all([first, duplicate]);
    expect(a).toEqual(b);
    expect(a.ok).toBe(true);

    // Old epoch response is suppressed: a new epoch settles earlier reads as STALE
    // and the late old-epoch response never lands.
    const oldEpoch = client.read('dashboard', SCOPE, undefined, { epoch: 1, revision: 2 });
    const oldRequestId = postedRequestAt(worker, 1).requestId as string;
    const newEpoch = client.read('dashboard', SCOPE, undefined, { epoch: 2, revision: 2 });
    const newRequestId = postedRequestAt(worker, 2).requestId as string;
    const stale = await oldEpoch;
    expect(stale).toMatchObject({ ok: false, code: 'STALE', dataStatus: 'unchanged' });
    // Late response for the old request id is ignored (no pending entry).
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId: oldRequestId,
      ok: true,
      kind: 'dashboard',
      scope: SCOPE,
      revision: 2,
      value: { stale: true },
    });
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId: newRequestId,
      ok: true,
      kind: 'dashboard',
      scope: SCOPE,
      revision: 2,
      value: { fresh: true },
    });
    const fresh = await newEpoch;
    expect(fresh.ok).toBe(true);
    if (!fresh.ok) throw new Error('expected ok');
    expect(fresh.value.value).toEqual({ fresh: true });

    // A response with a lower revision or a mismatched scope is rejected as STALE.
    const behind = client.read('dashboard', SCOPE, undefined, { epoch: 2, revision: 5 });
    const behindId = postedRequestAt(worker, 3).requestId as string;
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId: behindId,
      ok: true,
      kind: 'dashboard',
      scope: SCOPE,
      revision: 4,
      value: { old: true },
    });
    expect(await behind).toMatchObject({ ok: false, code: 'STALE', dataStatus: 'unchanged' });

    const wrongScope = client.read('dashboard', SCOPE, undefined, { epoch: 2, revision: 5 });
    const wrongScopeId = postedRequestAt(worker, 4).requestId as string;
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId: wrongScopeId,
      ok: true,
      kind: 'dashboard',
      scope: { ...SCOPE, worldId: 'world_b' },
      revision: 5,
      value: { wrong: true },
    });
    expect(await wrongScope).toMatchObject({ ok: false, code: 'STALE', dataStatus: 'unchanged' });
    client.dispose();
  });

  it('validates requests before posting (fail-closed, no message)', async () => {
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const result = await client.read('people', SCOPE, { page: 0, pageSize: 0 }, { epoch: 1, revision: 0 });
    expect(result).toMatchObject({ ok: false, code: 'INVALID_REQUEST', dataStatus: 'unchanged' });
    expect(worker.posted).toHaveLength(0);
    client.dispose();
  });

  it('maps worker crashes and timeouts to dataStatus unknown', async () => {
    const crashWorker = new FakeWorker();
    const crashing = new UiM9EngineClient(crashWorker);
    const pending = crashing.load('world_a', 'main');
    crashWorker.emitError('worker crashed');
    const crashed = await pending;
    expect(crashed).toMatchObject({ ok: false, code: 'WORKER_FAILED', dataStatus: 'unknown' });
    const after = await crashing.load('world_a', 'main');
    expect(after).toMatchObject({ ok: false, dataStatus: 'unknown' });
    // No new message is posted after the worker failed.
    expect(crashWorker.posted).toHaveLength(1);

    const slowWorker = new FakeWorker();
    const slow = new UiM9EngineClient(slowWorker, { timeoutMs: 20 });
    const timedOut = await slow.load('world_a', 'main');
    expect(timedOut).toMatchObject({ ok: false, code: 'TIMEOUT', dataStatus: 'unknown' });
    // Late response after timeout is ignored (pending entry removed).
    slowWorker.emitMessage({ requestId: postedRequestAt(slowWorker, 0).requestId, ok: true, value: {} });
    slow.dispose();
  });

  it('dispose settles pending calls as CLIENT_CLOSED unknown and terminates the worker once', async () => {
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const pending = client.save();
    client.dispose();
    client.dispose();
    expect(worker.terminated).toBe(1);
    expect(await pending).toMatchObject({ ok: false, code: 'CLIENT_CLOSED', dataStatus: 'unknown' });
    const after = await client.load('world_a', 'main');
    expect(after).toMatchObject({ ok: false, code: 'CLIENT_CLOSED', dataStatus: 'unknown' });
  });

  it('factory creates a client and the legacy M9EngineClient/worker entry keeps its protocol', async () => {
    const worker = new FakeWorker();
    const client = createUiM9EngineClient(worker);
    expect(client).toBeInstanceOf(UiM9EngineClient);
    client.dispose();

    // Regression: the original client/worker entry is untouched and still posts
    // `{requestId, operation}` and resolves the same M9 worker response shape.
    const legacyWorker = new FakeWorker();
    const legacy = new M9EngineClient(legacyWorker as unknown as Worker);
    const pending = legacy.listStored();
    expect(legacyWorker.posted).toHaveLength(1);
    const request = postedRequestAt(legacyWorker, 0);
    expect(request.operation).toEqual({ type: 'listStored' });
    legacyWorker.emitMessage({ requestId: request.requestId, ok: true, value: [] });
    await expect(pending).resolves.toEqual([]);
    legacy.close();
  });
});
