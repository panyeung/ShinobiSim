import { afterEach, describe, expect, it, vi } from 'vitest';

import type { M6AdvanceCommand } from '../../src/workers/m6Protocol';
import type { M9AdvanceCommand } from '../../src/workers/m9Protocol';
import {
  UI_M9_CLIENT_DEFAULT_TIMEOUT_MS,
  UiM9EngineClient,
  type UiM9WorkerLike,
} from '../../src/workers/uiM9EngineClient';
import {
  UI_M6_CLIENT_DEFAULT_TIMEOUT_MS,
  UiM6EngineClient,
  createUiM6EngineClient,
} from '../../src/workers/uiM6EngineClient';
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

function postedRequestAt(worker: FakeWorker, index: number): Record<string, unknown> {
  const value = worker.posted[index];
  if (typeof value !== 'object' || value === null) throw new Error('posted message is not an object');
  return value as Record<string, unknown>;
}

function m9AdvanceCommand(
  actorId: string,
  expectedRevision: number,
  commandId: string,
  months = 12,
): M9AdvanceCommand {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  } as M9AdvanceCommand;
}

function m6AdvanceCommand(
  actorId: string,
  expectedRevision: number,
  commandId: string,
  months = 12,
): M6AdvanceCommand {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  } as M6AdvanceCommand;
}

const M6_SCOPE = { engine: 'm6' as const, worldId: 'world_000000000001', branchId: 'main' };

afterEach(() => {
  vi.useRealTimers();
});

describe('uiEngineTransport G1 inactivity timeout (fake clock)', () => {
  it('keeps an advance alive while progress messages keep arriving beyond the fixed 120s window', async () => {
    vi.useFakeTimers();
    expect(UI_M9_CLIENT_DEFAULT_TIMEOUT_MS).toBe(120_000);
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const observed: number[] = [];
    const pending = client.advance(
      m9AdvanceCommand('character_000001', 0, 'cmd-progress-1', 400),
      (progress) => observed.push(progress.completedMonths),
    );
    const requestId = postedRequestAt(worker, 0).requestId as string;

    // Four progress messages at 50s intervals push the operation to 200s,
    // beyond a fixed 120s total budget, then the response lands at 230s.
    for (let step = 1; step <= 4; step += 1) {
      await vi.advanceTimersByTimeAsync(50_000);
      worker.emitMessage({
        requestId,
        progress: { completedMonths: step * 50, totalMonths: 400, revision: step, monthIndex: step },
      });
    }
    await vi.advanceTimersByTimeAsync(30_000);
    worker.emitMessage({
      requestId,
      ok: true,
      value: { status: 'applied', commandId: 'cmd-progress-1', revision: 4, duplicate: false, events: [] },
    });

    const result = await pending;
    expect(result.ok).toBe(true);
    expect(observed).toEqual([50, 100, 150, 200]);
    client.dispose();
  });

  it('still reports unknown when the worker stays completely silent past the inactivity deadline', async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const pending = client.load('world_a', 'main');
    await vi.advanceTimersByTimeAsync(120_001);
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT', dataStatus: 'unknown' });
    client.dispose();
  });

  it('times out when progress stops for the whole inactivity window after the last progress message', async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const pending = client.advance(m9AdvanceCommand('character_000001', 0, 'cmd-stall-1', 40));
    const requestId = postedRequestAt(worker, 0).requestId as string;
    await vi.advanceTimersByTimeAsync(60_000);
    worker.emitMessage({
      requestId,
      progress: { completedMonths: 1, totalMonths: 40, revision: 1, monthIndex: 1 },
    });
    await vi.advanceTimersByTimeAsync(120_001);
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT', dataStatus: 'unknown' });
    client.dispose();
  });

  it('judges a worker crash on the error channel as unknown even after progress', async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const pending = client.advance(m9AdvanceCommand('character_000001', 0, 'cmd-crash-1', 40));
    const requestId = postedRequestAt(worker, 0).requestId as string;
    await vi.advanceTimersByTimeAsync(30_000);
    worker.emitMessage({
      requestId,
      progress: { completedMonths: 1, totalMonths: 40, revision: 1, monthIndex: 1 },
    });
    worker.emitError('worker crashed');
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'WORKER_FAILED', dataStatus: 'unknown' });
    client.dispose();
  });

  it('maps an explicit error response to a typed failure without marking data unknown', async () => {
    const worker = new FakeWorker();
    const client = new UiM9EngineClient(worker);
    const pending = client.load('world_a', 'main');
    const requestId = postedRequestAt(worker, 0).requestId as string;
    expect(requestId).toBe('ui-m9-1');
    worker.emitMessage({
      requestId,
      ok: false,
      error: { code: 'NOT_FOUND', message: 'missing world' },
    });
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND', dataStatus: 'unchanged' });
    client.dispose();
  });
});

describe('UiM6EngineClient shares the uiEngineTransport semantics', () => {
  it('wraps native M6 operations with ui-m6 request ids and validates before posting', async () => {
    expect(UI_M6_CLIENT_DEFAULT_TIMEOUT_MS).toBe(120_000);
    const worker = new FakeWorker();
    const client = new UiM6EngineClient(worker);
    const pending = client.load('world_000000000001');
    expect(worker.posted).toHaveLength(1);
    const request = postedRequestAt(worker, 0);
    expect(request.requestId).toBe('ui-m6-1');
    expect(request.operation).toEqual({ type: 'load', worldId: 'world_000000000001' });
    worker.emitMessage({ requestId: request.requestId, ok: true, value: { revision: 0 } });
    await expect(pending).resolves.toEqual({ ok: true, value: { revision: 0 } });

    const invalid = await client.create('');
    expect(invalid).toMatchObject({ ok: false, code: 'PROTOCOL_ERROR', dataStatus: 'unchanged' });
    expect(worker.posted).toHaveLength(1);
    client.dispose();
  });

  it('keeps an M6 advance alive across progress beyond the fixed 120s window and forwards progress', async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const client = createUiM6EngineClient(worker);
    expect(client).toBeInstanceOf(UiM6EngineClient);
    const observed: number[] = [];
    const pending = client.advance(
      m6AdvanceCommand('character_000001', 0, 'cmd-m6-progress-1', 400),
      (progress) => observed.push(progress.completedMonths),
    );
    const requestId = postedRequestAt(worker, 0).requestId as string;
    expect(postedRequestAt(worker, 0).operation).toMatchObject({ type: 'advance' });
    for (let step = 1; step <= 4; step += 1) {
      await vi.advanceTimersByTimeAsync(50_000);
      worker.emitMessage({
        requestId,
        progress: { completedMonths: step * 50, totalMonths: 400, revision: step, monthIndex: step },
      });
    }
    await vi.advanceTimersByTimeAsync(30_000);
    worker.emitMessage({
      requestId,
      ok: true,
      value: { status: 'applied', commandId: 'cmd-m6-progress-1', revision: 4, duplicate: false, events: [] },
    });
    const result = await pending;
    expect(result.ok).toBe(true);
    expect(observed).toEqual([50, 100, 150, 200]);
    client.dispose();
  });

  it('times an M6 advance out when progress stops for the inactivity window', async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker();
    const client = new UiM6EngineClient(worker);
    const pending = client.advance(m6AdvanceCommand('character_000001', 0, 'cmd-m6-stall-1', 40));
    const requestId = postedRequestAt(worker, 0).requestId as string;
    await vi.advanceTimersByTimeAsync(90_000);
    worker.emitMessage({
      requestId,
      progress: { completedMonths: 1, totalMonths: 40, revision: 1, monthIndex: 1 },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    // The single progress message extended the deadline past the original 120s.
    worker.emitMessage({
      requestId,
      progress: { completedMonths: 2, totalMonths: 40, revision: 2, monthIndex: 2 },
    });
    await vi.advanceTimersByTimeAsync(120_001);
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT', dataStatus: 'unknown' });
    client.dispose();
  });

  it('sends world and preflight reads over ui.read.v1 with the m6 scope', async () => {
    const worker = new FakeWorker();
    const client = new UiM6EngineClient(worker);
    const worldPending = client.read('world', M6_SCOPE, undefined, { epoch: 1, revision: 0 });
    const worldRequest = postedRequestAt(worker, 0);
    expect(worldRequest).toMatchObject({
      protocol: UI_READ_PROTOCOL,
      scope: M6_SCOPE,
      kind: 'world',
    });
    expect('payload' in worldRequest).toBe(false);
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId: worldRequest.requestId,
      ok: true,
      kind: 'world',
      scope: M6_SCOPE,
      revision: 0,
      value: { revision: 0, state: { month: 0 }, queries: {} },
    });
    const worldResult = await worldPending;
    expect(worldResult).toMatchObject({ ok: true });
    if (!worldResult.ok) throw new Error('expected ok world read');
    expect(worldResult.value).toMatchObject({ kind: 'world', scope: M6_SCOPE, revision: 0 });

    const command = { kind: 'set_focus', commandId: 'cmd-1', actorId: 'character_000001', expectedRevision: 0 };
    const preflightPending = client.preflight(command, M6_SCOPE, { epoch: 1, revision: 0 });
    const preflightRequest = postedRequestAt(worker, 1);
    expect(preflightRequest).toMatchObject({
      protocol: UI_READ_PROTOCOL,
      scope: M6_SCOPE,
      kind: 'preflight',
      payload: { command },
    });
    worker.emitMessage({
      protocol: UI_READ_PROTOCOL,
      requestId: preflightRequest.requestId,
      ok: true,
      kind: 'preflight',
      scope: M6_SCOPE,
      revision: 0,
      value: { revision: 0, status: 'rejected', code: 'FOCUS_ALREADY_SET' },
    });
    await expect(preflightPending).resolves.toEqual({
      ok: true,
      value: { revision: 0, status: 'rejected', code: 'FOCUS_ALREADY_SET' },
    });
    client.dispose();
  });

  it('maps M6 worker crashes and explicit error responses to typed failures', async () => {
    const crashWorker = new FakeWorker();
    const crashing = new UiM6EngineClient(crashWorker);
    const pending = crashing.save();
    crashWorker.emitError('m6 worker crashed');
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'WORKER_FAILED', dataStatus: 'unknown' });

    const errorWorker = new FakeWorker();
    const client = new UiM6EngineClient(errorWorker);
    const savePending = client.save();
    const requestId = postedRequestAt(errorWorker, 0).requestId as string;
    errorWorker.emitMessage({
      requestId,
      ok: false,
      error: { code: 'SAVE_CONFLICT', message: 'conflict' },
    });
    await expect(savePending).resolves.toMatchObject({ ok: false, code: 'SAVE_CONFLICT', dataStatus: 'unchanged' });

    const disposedPending = client.save();
    client.dispose();
    await expect(disposedPending).resolves.toMatchObject({ ok: false, code: 'CLIENT_CLOSED', dataStatus: 'unknown' });
    crashing.dispose();
  });
});
