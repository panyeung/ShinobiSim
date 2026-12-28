/**
 * M10 UI worker entry: native M9 worker protocol passthrough plus the
 * `ui.read.v1` read-only sidecar (design §4.1, D53). One live world is owned by
 * the single composed `UiM9EngineService` (no second engine).
 */
import { UiM9EngineService } from './uiM9EngineService';
import { M9ServiceError } from './m9EngineService';
import {
  errorMessage,
  m9WorkerRequestSchema,
  type M9WorkerProgressMessage,
  type M9WorkerResponse,
} from './m9Protocol';
import { UI_READ_PROTOCOL, type UiReadResponse } from './uiReadProtocol';

const service = new UiM9EngineService();
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: M9WorkerResponse | M9WorkerProgressMessage | UiReadResponse): void;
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
    const parsed = m9WorkerRequestSchema.safeParse(event.data);
    if (!parsed.success) {
      const candidate = event.data as { readonly requestId?: unknown } | null | undefined;
      const requestId = typeof candidate?.requestId === 'string' ? candidate.requestId : 'invalid';
      scope.postMessage({
        requestId,
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'M9 worker request failed schema validation',
        },
      });
      return;
    }
    const { requestId, operation } = parsed.data;
    try {
      const value = await service.handle(operation, (progress) => {
        scope.postMessage({ requestId, progress } satisfies M9WorkerProgressMessage);
      });
      scope.postMessage({ requestId, ok: true, value });
    } catch (error) {
      const payload = error instanceof M9ServiceError
        ? { code: error.code, message: error.message }
        : { code: 'WORKER_FAILED' as const, message: errorMessage(error) };
      scope.postMessage({ requestId, ok: false, error: payload });
    }
  })();
};
