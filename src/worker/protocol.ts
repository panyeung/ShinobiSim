import type { GameService } from '../store/service';

type Methods = { [K in keyof GameService]: GameService[K] extends (...args: never[]) => unknown ? K : never }[keyof GameService];
export type Method = Methods;
export interface Request { id: number; method: Method; args: unknown[] }
export interface ReplyError { code: string; at: string; message: string }
export type Reply = { id: number; result: unknown } | { id: number; progress: number[] } | { id: number; error: ReplyError };

export class RemoteError extends Error {
  constructor(readonly code: string, readonly at: string, message: string) {
    super(message);
  }
}

type Client = { [K in Method]: (...args: Parameters<GameService[K]>) => Promise<Awaited<ReturnType<GameService[K]>>> };

/** 主线程一侧：把方法调用变成消息。进度回调留在主线程。 */
export function connect(worker: Pick<Worker, 'postMessage'> & { onmessage: ((event: MessageEvent<Reply>) => void) | null }): Client {
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; progress?: (...values: number[]) => void }>();
  let next = 1;
  worker.onmessage = ({ data }) => {
    const entry = waiting.get(data.id);
    if (entry === undefined) return;
    if ('progress' in data) return entry.progress?.(...data.progress);
    waiting.delete(data.id);
    if ('error' in data) entry.reject(new RemoteError(data.error.code, data.error.at, data.error.message));
    else entry.resolve(data.result);
  };
  return new Proxy({} as Client, {
    get: (_target, method: string) => (...args: unknown[]) => new Promise((resolve, reject) => {
      const last = args.at(-1);
      const progress = typeof last === 'function' ? (args.pop() as (...values: number[]) => void) : undefined;
      const id = next;
      next += 1;
      waiting.set(id, { resolve, reject, progress });
      worker.postMessage({ id, method: method as Method, args });
    }),
  });
}
