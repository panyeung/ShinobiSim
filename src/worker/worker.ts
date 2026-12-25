/// <reference lib="webworker" />
import { Database } from '../store/db';
import { GameService, type Hooks } from '../store/service';
import type { Reply, Request } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const hooks: Hooks = {
  now: () => Date.now(),
  newId: () => crypto.randomUUID(),
  clock: () => performance.now(),
  pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
  lock: (name) => {
    if (!('locks' in navigator)) return Promise.resolve(() => undefined);
    return new Promise((resolve, reject) => {
      navigator.locks.request(name, { ifAvailable: true }, (lock) => {
        if (lock === null) {
          resolve(null);
          return undefined;
        }
        return new Promise<void>((release) => resolve(() => release()));
      }).catch(reject);
    });
  },
};

const ready = Database.open().then((db) => new GameService(db, hooks));
// 除取消以外的请求依次处理，保证存取次序。
let queue: Promise<unknown> = Promise.resolve();

self.onmessage = (message: MessageEvent<Request>) => {
  const { id, method, args } = message.data;
  const send = (reply: Reply): void => self.postMessage(reply);
  const run = async (): Promise<void> => {
    try {
      const service = await ready;
      const call = service[method] as (...input: unknown[]) => unknown;
      const progress = (...values: number[]): void => send({ id, progress: values });
      const result = await call.apply(service, method === 'create' || method === 'advance' ? [...args, progress] : args);
      send({ id, result });
    } catch (error) {
      const known = error as { code?: unknown; at?: unknown; message?: unknown };
      send({ id, error: { code: typeof known.code === 'string' ? known.code : 'ERROR', at: typeof known.at === 'string' ? known.at : '', message: error instanceof Error ? error.message : String(error) } });
    }
  };
  if (method === 'cancel') void run();
  else queue = queue.then(run);
};
