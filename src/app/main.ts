import './styles.css';

import { createEngineClient } from '../workers/engineClient';
import { openSaveStore } from '../persistence/store';
import { createWorldLock } from '../persistence/worldLock';
import { DiagnosticApp } from './diagnosticApp';
import { mountDiagnosticApp } from './view';

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  throw new Error('Missing #app mount point');
}

const store = openSaveStore();
const app = new DiagnosticApp({
  client: createEngineClient(),
  store,
  now: () => Date.now(),
  worldLock: createWorldLock(navigator.locks),
});

window.addEventListener('beforeunload', () => {
  app.dispose();
  store.close();
});

mountDiagnosticApp(root, app);
