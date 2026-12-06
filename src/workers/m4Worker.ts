import { M4EngineService } from './m4EngineService';
import { errorMessage, type M4WorkerRequest, type M4WorkerResponse } from './m4Protocol';

const service = new M4EngineService();
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<M4WorkerRequest>) => void) | null;
  postMessage(message: M4WorkerResponse): void;
};

scope.onmessage = (event) => {
  void (async () => {
    const { requestId, operation } = event.data;
    try {
      const value = await service.handle(operation);
      scope.postMessage({ requestId, ok: true, value });
    } catch (error) {
      scope.postMessage({ requestId, ok: false, error: errorMessage(error) });
    }
  })();
};
