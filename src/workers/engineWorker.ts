import { EngineService } from './engineService';
import { isClientMessage, type ServerMessage } from './protocol';

interface WorkerScope {
  postMessage(message: ServerMessage): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

const scope = self as unknown as WorkerScope;
const service = new EngineService((message) => scope.postMessage(message));

scope.addEventListener('message', (event: MessageEvent) => {
  if (!isClientMessage(event.data)) {
    scope.postMessage({
      type: 'fault',
      code: 'INVALID_MESSAGE',
      message: 'Worker received a message that is not part of the client protocol',
    });
    return;
  }
  void service.handle(event.data);
});
