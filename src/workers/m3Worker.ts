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
      let value;
      switch (operation.type) {
        case 'create': value = await service.create(operation.seed); break;
        case 'load': value = await service.load(operation.worldId); break;
        case 'migrateStored': value = await service.migrateStored(operation.sourceWorldId); break;
        case 'migratePortable': value = await service.migratePortable(operation.text); break;
        case 'command': value = await service.execute(operation.command); break;
        case 'query': value = service.query(operation.query); break;
      }
      scope.postMessage({ requestId, ok: true, value });
    } catch (error) {
      scope.postMessage({ requestId, ok: false, error: errorMessage(error) });
    }
  })();
};
