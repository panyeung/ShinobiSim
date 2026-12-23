import { M8EngineService, M8ServiceError } from './m8EngineService';
import {
  errorMessage,
  m8WorkerRequestSchema,
  type M8WorkerProgressMessage,
  type M8WorkerResponse,
} from './m8Protocol';

const service = new M8EngineService();
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: M8WorkerResponse | M8WorkerProgressMessage): void;
};

scope.onmessage = (event) => {
  void (async () => {
    const parsed = m8WorkerRequestSchema.safeParse(event.data);
    if (!parsed.success) {
      const candidate = event.data as { readonly requestId?: unknown } | null | undefined;
      const requestId = typeof candidate?.requestId === 'string' ? candidate.requestId : 'invalid';
      scope.postMessage({
        requestId,
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'M8 worker request failed schema validation',
        },
      });
      return;
    }
    const { requestId, operation } = parsed.data;
    try {
      const value = await service.handle(operation, (progress) => {
        scope.postMessage({ requestId, progress } satisfies M8WorkerProgressMessage);
      });
      scope.postMessage({ requestId, ok: true, value });
    } catch (error) {
      const payload = error instanceof M8ServiceError
        ? { code: error.code, message: error.message }
        : { code: 'WORKER_FAILED' as const, message: errorMessage(error) };
      scope.postMessage({ requestId, ok: false, error: payload });
    }
  })();
};
