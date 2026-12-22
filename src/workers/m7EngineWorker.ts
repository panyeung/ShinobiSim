import { M7EngineService, M7ServiceError } from './m7EngineService';
import {
  errorMessage,
  m7WorkerRequestSchema,
  type M7WorkerProgressMessage,
  type M7WorkerResponse,
} from './m7Protocol';

const service = new M7EngineService();
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: M7WorkerResponse | M7WorkerProgressMessage): void;
};

scope.onmessage = (event) => {
  void (async () => {
    const parsed = m7WorkerRequestSchema.safeParse(event.data);
    if (!parsed.success) {
      const candidate = event.data as { readonly requestId?: unknown } | null | undefined;
      const requestId = typeof candidate?.requestId === 'string' ? candidate.requestId : 'invalid';
      scope.postMessage({
        requestId,
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'M7 worker request failed schema validation',
        },
      });
      return;
    }
    const { requestId, operation } = parsed.data;
    try {
      const value = await service.handle(operation, (progress) => {
        scope.postMessage({ requestId, progress } satisfies M7WorkerProgressMessage);
      });
      scope.postMessage({ requestId, ok: true, value });
    } catch (error) {
      const payload = error instanceof M7ServiceError
        ? { code: error.code, message: error.message }
        : { code: 'WORKER_FAILED' as const, message: errorMessage(error) };
      scope.postMessage({ requestId, ok: false, error: payload });
    }
  })();
};
