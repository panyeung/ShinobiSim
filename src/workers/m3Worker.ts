import { errorMessage, type M3WorkerRequest, type M3WorkerResponse } from './m3Protocol';
import { M3EngineService } from './m3EngineService';

const service = new M3EngineService();
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<M3WorkerRequest>) => void) | null;
  postMessage(message: M3WorkerResponse): void;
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
