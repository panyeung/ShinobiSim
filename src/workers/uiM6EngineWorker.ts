/**
 * M11 M6 UI worker entry: native M6 worker protocol passthrough plus the
 * `ui.read.v1` read/preflight sidecar (design §5.4, D58). One live world is
 * owned by the single composed `UiM6EngineService` (no second engine).
 */
import { M6ServiceError } from './m6EngineService';
import { UiM6EngineService } from './uiM6EngineService';
import {
  errorMessage,
  m6WorkerRequestSchema,
  type M6WorkerProgressMessage,
  type M6WorkerResponse,
} from './m6Protocol';
import { UI_READ_PROTOCOL, type UiReadResponse } from './uiReadProtocol';

const service = new UiM6EngineService();
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: M6WorkerResponse | M6WorkerProgressMessage | UiReadResponse): void;
};

function isUiReadMessage(data: unknown): data is Record<string, unknown> {
  return typeof data === 'object' && data !== null && !Array.isArray(data)
    && (data as { readonly protocol?: unknown }).protocol === UI_READ_PROTOCOL;
}

scope.onmessage = (event) => {
  void (async () => {
    if (isUiReadMessage(event.data)) {
      const response = await service.handleUiRead(event.data);
      scope.postMessage(response);
      return;
    }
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
