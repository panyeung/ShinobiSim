import { M6EngineService, M6ServiceError } from './m6EngineService';
import {
  errorMessage,
  m6WorkerRequestSchema,
  type M6WorkerProgressMessage,
  type M6WorkerResponse,
} from './m6Protocol';

const service = new M6EngineService();
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: M6WorkerResponse | M6WorkerProgressMessage): void;
};

scope.onmessage = (event) => {
  void (async () => {
    const parsed = m6WorkerRequestSchema.safeParse(event.data);
    if (!parsed.success) {
      const candidate = event.data as { readonly requestId?: unknown } | null | undefined;
      const requestId = typeof candidate?.requestId === 'string' ? candidate.requestId : 'invalid';
      scope.postMessage({
        requestId,
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'M6 worker request failed schema validation',
        },
      });
      return;
    }
    const { requestId, operation } = parsed.data;
    try {
      const value = await service.handle(operation, (progress) => {
        scope.postMessage({ requestId, progress } satisfies M6WorkerProgressMessage);
      });
      scope.postMessage({ requestId, ok: true, value });
    } catch (error) {
      const payload = error instanceof M6ServiceError
        ? { code: error.code, message: error.message }
        : { code: 'WORKER_FAILED' as const, message: errorMessage(error) };
      scope.postMessage({ requestId, ok: false, error: payload });
    }
  })();
};
