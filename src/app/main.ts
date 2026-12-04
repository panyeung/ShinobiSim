import './styles.css';

import { createEngineClient } from '../workers/engineClient';
import { createM3EngineClient, type M3EngineClient } from '../workers/m3EngineClient';
import type { M3EngineQuery } from '../workers/m3Protocol';
import { openSaveStore } from '../persistence/store';
import { createWorldLock } from '../persistence/worldLock';
import { DiagnosticApp } from './diagnosticApp';
import { createM3ViewActions, mountDiagnosticApp, type M3ViewOptions } from './view';

const appRoot = document.querySelector<HTMLElement>('#app');
if (!appRoot) {
  throw new Error('Missing #app mount point');
}
const root: HTMLElement = appRoot;

const store = openSaveStore();
const app = new DiagnosticApp({
  client: createEngineClient(),
  store,
  now: () => Date.now(),
  worldLock: createWorldLock(navigator.locks),
});

let m3Client: M3EngineClient | null = null;
let disposeApp: () => void = () => undefined;
let mode: 'm2' | 'm3' = 'm2';
let lastM3WorldId = window.localStorage.getItem('shinobi:m3-world') ?? '';

function getM3Client(): M3EngineClient {
  m3Client ??= createM3EngineClient();
  return m3Client;
}

function setEntryStatus(text: string, tone: 'idle' | 'bad' | 'good'): void {
  const status = root.querySelector<HTMLElement>('[data-testid="m3-entry-status"]');
  if (!status) return;
  status.textContent = text;
  status.dataset.tone = tone;
}

function appendM3EntryControls(): void {
  const section = document.createElement('section');
  section.className = 'card';
  section.setAttribute('aria-labelledby', 'm3-entry-heading');
  section.dataset.testid = 'm3-entry';

  const heading = document.createElement('h2');
  heading.id = 'm3-entry-heading';
  heading.textContent = 'M3 public playtest';
  section.append(heading);

  const seedLabel = document.createElement('label');
  seedLabel.className = 'seed-field';
  const seedInput = document.createElement('input');
  seedInput.dataset.testid = 'm3-seed';
  seedInput.type = 'text';
  seedInput.value = 'm3-seed';
  seedInput.autocomplete = 'off';
  seedLabel.append('Seed ', seedInput);
  section.append(seedLabel);

  const worldLabel = document.createElement('label');
  worldLabel.className = 'seed-field';
  const worldInput = document.createElement('input');
  worldInput.dataset.testid = 'm3-world-id';
  worldInput.type = 'text';
  worldInput.value = lastM3WorldId;
  worldInput.autocomplete = 'off';
  worldLabel.append('World id ', worldInput);
  section.append(worldLabel);

  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  const createButton = document.createElement('button');
  createButton.dataset.testid = 'm3-create';
  createButton.textContent = 'Create M3 world';
  const loadButton = document.createElement('button');
  loadButton.dataset.testid = 'm3-load';
  loadButton.textContent = 'Open M3 world';
  buttons.append(createButton, loadButton);
  section.append(buttons);

  const status = document.createElement('p');
  status.dataset.testid = 'm3-entry-status';
  status.dataset.tone = 'idle';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = 'M3 is optional. Create a world or open a saved one.';
  section.append(status);

  const enterM3 = async (action: () => Promise<string>): Promise<void> => {
    if (mode !== 'm2') return;
    createButton.disabled = true;
    loadButton.disabled = true;
    setEntryStatus('Opening M3…', 'idle');
    try {
      lastM3WorldId = await action();
      window.localStorage.setItem('shinobi:m3-world', lastM3WorldId);
      mode = 'm3';
      disposeApp();
      disposeApp = mountDiagnosticApp(root, app, buildM3ViewOptions());
      appendM3ModeControls();
      setEntryStatus(`M3 world ${lastM3WorldId} opened.`, 'good');
    } catch (error) {
      setEntryStatus(`M3 is unavailable: ${error instanceof Error ? error.message : String(error)}`, 'bad');
    } finally {
      createButton.disabled = false;
      loadButton.disabled = false;
    }
  };

  createButton.addEventListener('click', () => {
    void enterM3(async () => {
      const state = await getM3Client().create(seedInput.value);
      return state.worldId;
    });
  });

  loadButton.addEventListener('click', () => {
    void enterM3(async () => {
      const worldId = worldInput.value.trim();
      if (!worldId) throw new Error('enter a saved M3 world id');
      const state = await getM3Client().load(worldId);
      return state.worldId;
    });
  });

  root.append(section);
}

function appendM3ModeControls(): void {
  const section = document.createElement('section');
  section.className = 'card';
  section.dataset.testid = 'm3-mode';
  const heading = document.createElement('h2');
  heading.textContent = 'M3 mode';
  section.append(heading);

  const status = document.createElement('p');
  status.dataset.testid = 'm3-entry-status';
  status.dataset.tone = 'good';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = `M3 world ${lastM3WorldId} opened.`;
  section.append(status);

  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  const back = document.createElement('button');
  back.dataset.testid = 'm3-back';
  back.textContent = 'Return to M2';
  back.addEventListener('click', () => {
    disposeApp();
    m3Client?.close();
    m3Client = null;
    mode = 'm2';
    renderM2();
  });
  buttons.append(back);
  section.append(buttons);
  root.append(section);
}

async function advanceM3(client: M3EngineClient): Promise<void> {
  // shortcut: M3 advance is still merging; remove this guard when the worker method lands.
  const advance = (client as { advance?: (policy: 'important-events') => Promise<unknown> }).advance;
  if (typeof advance !== 'function') {
    throw new Error('M3 advance is unavailable in this build');
  }
  await advance.call(client, 'important-events');
}

function buildM3ViewOptions(): M3ViewOptions {
  const client = getM3Client();
  return {
    query: { query: (query: M3EngineQuery) => client.query(query) },
    actions: createM3ViewActions(client),
    onAdvance: () => advanceM3(client),
  };
}

function renderM2(): void {
  disposeApp = mountDiagnosticApp(root, app);
  appendM3EntryControls();
}

window.addEventListener('beforeunload', () => {
  disposeApp();
  m3Client?.close();
  store.close();
});

renderM2();
