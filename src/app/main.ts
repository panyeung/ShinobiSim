import './styles.css';

import { createEngineClient } from '../workers/engineClient';
import { createM3EngineClient, type M3EngineClient } from '../workers/m3EngineClient';
import type { M4EngineClient } from '../workers/m4EngineClient';
import type { M5EngineClient } from '../workers/m5EngineClient';
import type { M6EngineClient } from '../workers/m6EngineClient';
import type { M7EngineClient } from '../workers/m7EngineClient';
import type { M8EngineClient } from '../workers/m8EngineClient';
import type { M9EngineClient } from '../workers/m9EngineClient';
import type { M3EngineQuery } from '../workers/m3Protocol';
import type { M4WorldState } from '../simulation/core/m4State';
import { M5_PROFESSION_IDS, type M5WorldState } from '../simulation/core/m5Types';
import type { M6WorldState } from '../simulation/core/m6Types';
import type { M7WorldState } from '../simulation/core/m7Types';
import type { M8WorldState } from '../simulation/core/m8Types';
import { isM8CreateCancelled } from '../workers/m8Protocol';
import { openSaveStore } from '../persistence/store';
import { createWorldLock } from '../persistence/worldLock';
import { DiagnosticApp } from './diagnosticApp';
import { createM3ViewActions, mountDiagnosticApp, type M3ViewOptions } from './view';
import {
  describeM5Error,
  localizeM5Text,
  localizeProfessionId,
  localizeUiDom,
  localizeUiText,
} from './localization';
import { describeM6Error, localizeM6Text } from './m6Localization';
import { describeM7Error, localizeM7Text } from './m7Localization';
import {
  m8CreateCommandId,
  m8FileToBase64,
  m8HistoricalStartMonthsFromValue,
  m8HistoricalStartOptions,
} from './m8App';
import { describeM8Error, localizeM8Text } from './m8Localization';
import { describeM9Error, localizeM9Text } from './m9Localization';

const appRoot = document.querySelector<HTMLElement>('#app');
if (!appRoot) {
  throw new Error('Missing #app mount point');
}
const root: HTMLElement = appRoot;

const store = openSaveStore();
const createApp = (): DiagnosticApp => new DiagnosticApp({
  client: createEngineClient(), store, now: () => Date.now(), worldLock: createWorldLock(navigator.locks),
});
let app: DiagnosticApp;

let m3Client: M3EngineClient | null = null;
let m4Client: M4EngineClient | null = null;
let m5Client: M5EngineClient | null = null;
let m6Client: M6EngineClient | null = null;
let m7Client: M7EngineClient | null = null;
let m8Client: M8EngineClient | null = null;
let m9Client: M9EngineClient | null = null;
let disposeApp: () => void = () => undefined;
let disposeM4View: () => void = () => undefined;
let disposeM5View: () => void = () => undefined;
let disposeM6View: () => void = () => undefined;
let disposeM7View: () => void = () => undefined;
let disposeM8View: () => void = () => undefined;
let disposeM9View: () => void = () => undefined;
let mode: 'm2' | 'm3' | 'm4' | 'm5' | 'm6' | 'm7' | 'm8' | 'm9' = 'm2';
const M6_WORLD_STORAGE_KEY = 'shinobi:m6-world';
const M7_WORLD_STORAGE_KEY = 'shinobi:m7-world';
const M8_WORLD_STORAGE_KEY = 'shinobi:m8-world';
let lastM3WorldId = window.localStorage.getItem('shinobi:m3-world') ?? '';
let lastM4WorldId = window.localStorage.getItem('shinobi:m4-world') ?? '';
let lastM5WorldId = window.localStorage.getItem('shinobi:m5-world') ?? '';
let lastM6WorldId = window.localStorage.getItem(M6_WORLD_STORAGE_KEY) ?? '';
let lastM7WorldId = window.localStorage.getItem(M7_WORLD_STORAGE_KEY) ?? '';

function rememberM6World(worldId: string): boolean {
  lastM6WorldId = worldId;
  try {
    window.localStorage.setItem(M6_WORLD_STORAGE_KEY, worldId);
    return true;
  } catch {
    return false;
  }
}

function onM6WorldActivated(worldId: string): void {
  if (!rememberM6World(worldId)) throw new Error(localizeM6Text('m6.entry.worldUnremembered'));
}

function rememberM7World(worldId: string): boolean {
  lastM7WorldId = worldId;
  try {
    window.localStorage.setItem(M7_WORLD_STORAGE_KEY, worldId);
    return true;
  } catch {
    return false;
  }
}

function onM7WorldActivated(worldId: string): void {
  if (!rememberM7World(worldId)) throw new Error(localizeM7Text('m7.entry.worldUnremembered'));
}

function rememberM8World(worldId: string): boolean {
  try {
    window.localStorage.setItem(M8_WORLD_STORAGE_KEY, worldId);
    return true;
  } catch {
    return false;
  }
}

function onM8WorldActivated(worldId: string): void {
  if (!rememberM8World(worldId)) throw new Error(localizeM8Text('m8.entry.worldUnremembered'));
}

function getM3Client(): M3EngineClient {
  m3Client ??= createM3EngineClient();
  return m3Client;
}

async function getM4Client(): Promise<M4EngineClient> {
  m4Client ??= (await import('../workers/m4EngineClient')).createM4EngineClient();
  return m4Client;
}

async function getM5Client(): Promise<M5EngineClient> {
  m5Client ??= (await import('../workers/m5EngineClient')).createM5EngineClient();
  return m5Client;
}

async function getM6Client(): Promise<M6EngineClient> {
  m6Client ??= (await import('../workers/m6EngineClient')).createM6EngineClient();
  return m6Client;
}

async function getM7Client(): Promise<M7EngineClient> {
  m7Client ??= (await import('../workers/m7EngineClient')).createM7EngineClient();
  return m7Client;
}

async function getM8Client(): Promise<M8EngineClient> {
  m8Client ??= (await import('../workers/m8EngineClient')).createM8EngineClient();
  return m8Client;
}

async function getM9Client(): Promise<M9EngineClient> {
  m9Client ??= (await import('../workers/m9EngineClient')).createM9EngineClient();
  return m9Client;
}

function setEntryStatus(text: string, tone: 'idle' | 'bad' | 'good'): void {
  const status = root.querySelector<HTMLElement>('[data-testid="m3-entry-status"]');
  if (!status) return;
  status.textContent = localizeUiText(text);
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
      app = createApp();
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
  localizeUiDom(section);
}

function appendM4EntryControls(): void {
  const section = document.createElement('section');
  section.className = 'card';
  section.setAttribute('aria-labelledby', 'm4-entry-heading');
  section.dataset.testid = 'm4-entry';
  const heading = document.createElement('h2');
  heading.id = 'm4-entry-heading';
  heading.textContent = 'M4 combat playtest';
  section.append(heading);

  const seedLabel = document.createElement('label');
  seedLabel.className = 'seed-field';
  const seedInput = document.createElement('input');
  seedInput.dataset.testid = 'm4-seed';
  seedInput.type = 'text';
  seedInput.value = 'm4-playtest';
  seedInput.autocomplete = 'off';
  seedLabel.append('Seed ', seedInput);
  section.append(seedLabel);

  const worldLabel = document.createElement('label');
  worldLabel.className = 'seed-field';
  const worldInput = document.createElement('input');
  worldInput.dataset.testid = 'm4-world-id';
  worldInput.type = 'text';
  worldInput.value = lastM4WorldId;
  worldInput.autocomplete = 'off';
  worldLabel.append('M4 world id ', worldInput);
  section.append(worldLabel);

  const sourceLabel = document.createElement('label');
  sourceLabel.className = 'seed-field';
  const sourceInput = document.createElement('input');
  sourceInput.dataset.testid = 'm4-source-world-id';
  sourceInput.type = 'text';
  sourceInput.autocomplete = 'off';
  sourceLabel.append('M3 source world id ', sourceInput);
  section.append(sourceLabel);

  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  const createButton = document.createElement('button');
  createButton.dataset.testid = 'm4-create';
  createButton.textContent = 'Create M4 world';
  const loadButton = document.createElement('button');
  loadButton.dataset.testid = 'm4-load';
  loadButton.textContent = 'Open M4 world';
  const migrateButton = document.createElement('button');
  migrateButton.dataset.testid = 'm4-migrate';
  migrateButton.textContent = 'Migrate stored M3 world';
  buttons.append(createButton, loadButton, migrateButton);
  section.append(buttons);

  const status = document.createElement('p');
  status.dataset.testid = 'm4-entry-status';
  status.dataset.tone = 'idle';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = 'Create an M4 world, reopen one, or migrate an existing M3 save.';
  section.append(status);

  const setStatus = (text: string, tone: 'idle' | 'good' | 'bad'): void => {
    status.textContent = localizeUiText(text);
    status.dataset.tone = tone;
  };
  const enterM4 = async (action: () => Promise<M4WorldState>): Promise<void> => {
    if (mode !== 'm2') return;
    createButton.disabled = true;
    loadButton.disabled = true;
    migrateButton.disabled = true;
    setStatus('Opening M4…', 'idle');
    try {
      const state = await action();
      const { mountM4Playtest } = await import('./m4Playtest');
      lastM4WorldId = state.worldId;
      window.localStorage.setItem('shinobi:m4-world', lastM4WorldId);
      mode = 'm4';
      disposeApp();
      root.replaceChildren();
      disposeM4View = mountM4Playtest(root, await getM4Client(), state, () => {
        disposeM4View();
        m4Client?.close();
        m4Client = null;
        mode = 'm2';
        renderM2();
      });
    } catch (error) {
      setStatus(`M4 is unavailable: ${error instanceof Error ? error.message : String(error)}`, 'bad');
    } finally {
      createButton.disabled = false;
      loadButton.disabled = false;
      migrateButton.disabled = false;
    }
  };

  createButton.addEventListener('click', () => void enterM4(async () => (await getM4Client()).create(seedInput.value)));
  loadButton.addEventListener('click', () => void enterM4(() => {
    const worldId = worldInput.value.trim();
    if (!worldId) throw new Error('enter a saved M4 world id');
    return getM4Client().then((client) => client.load(worldId));
  }));
  migrateButton.addEventListener('click', () => void enterM4(() => {
    const worldId = sourceInput.value.trim();
    if (!worldId) throw new Error('enter a stored M3 source world id');
    return getM4Client().then((client) => client.migrateStored(worldId));
  }));
  root.append(section);
  localizeUiDom(section);
}

function appendM5EntryControls(): void {
  const section = document.createElement('section');
  section.className = 'card m5-entry';
  section.setAttribute('aria-labelledby', 'm5-entry-heading');
  section.dataset.testid = 'm5-entry';

  const heading = document.createElement('h2');
  heading.id = 'm5-entry-heading';
  heading.textContent = localizeM5Text('m5.entry.heading');
  section.append(heading);

  const seedLabel = document.createElement('label');
  seedLabel.className = 'seed-field';
  const seedInput = document.createElement('input');
  seedInput.dataset.testid = 'm5-seed';
  seedInput.type = 'text';
  seedInput.value = 'm5-campaign-1';
  seedInput.autocomplete = 'off';
  seedLabel.append(localizeM5Text('m5.entry.seedLabel'), seedInput);
  section.append(seedLabel);

  const professionLabel = document.createElement('label');
  professionLabel.className = 'seed-field';
  const professionSelect = document.createElement('select');
  professionSelect.dataset.testid = 'm5-profession';
  const defaultProfession = document.createElement('option');
  defaultProfession.value = '';
  defaultProfession.textContent = localizeM5Text('m5.entry.professionDefault');
  professionSelect.append(defaultProfession);
  for (const professionId of M5_PROFESSION_IDS) {
    const option = document.createElement('option');
    option.value = professionId;
    option.textContent = localizeProfessionId(professionId);
    professionSelect.append(option);
  }
  professionLabel.append(localizeM5Text('m5.entry.professionLabel'), professionSelect);
  section.append(professionLabel);

  const worldLabel = document.createElement('label');
  worldLabel.className = 'seed-field';
  const worldInput = document.createElement('input');
  worldInput.dataset.testid = 'm5-world-id';
  worldInput.type = 'text';
  worldInput.value = lastM5WorldId;
  worldInput.autocomplete = 'off';
  worldLabel.append(localizeM5Text('m5.entry.worldLabel'), worldInput);
  section.append(worldLabel);

  const sourceLabel = document.createElement('label');
  sourceLabel.className = 'seed-field';
  const sourceInput = document.createElement('input');
  sourceInput.dataset.testid = 'm5-source-world-id';
  sourceInput.type = 'text';
  sourceInput.autocomplete = 'off';
  sourceLabel.append(localizeM5Text('m5.entry.sourceLabel'), sourceInput);
  section.append(sourceLabel);

  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  const createButton = document.createElement('button');
  createButton.dataset.testid = 'm5-create';
  createButton.textContent = localizeM5Text('m5.entry.create');
  const loadButton = document.createElement('button');
  loadButton.dataset.testid = 'm5-load';
  loadButton.textContent = localizeM5Text('m5.entry.open');
  const migrateButton = document.createElement('button');
  migrateButton.dataset.testid = 'm5-migrate';
  migrateButton.textContent = localizeM5Text('m5.entry.migrate');
  buttons.append(createButton, loadButton, migrateButton);
  section.append(buttons);

  const status = document.createElement('p');
  status.dataset.testid = 'm5-entry-status';
  status.dataset.tone = 'idle';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = localizeM5Text('m5.entry.initialStatus');
  section.append(status);

  const setStatus = (text: string, tone: 'idle' | 'good' | 'bad'): void => {
    status.textContent = text;
    status.dataset.tone = tone;
  };
  const enterM5 = async (action: () => Promise<M5WorldState>): Promise<void> => {
    if (mode !== 'm2') return;
    createButton.disabled = true;
    loadButton.disabled = true;
    migrateButton.disabled = true;
    setStatus(localizeM5Text('m5.entry.opening'), 'idle');
    try {
      const state = await action();
      const { mountM5Playtest } = await import('./m5View');
      const client = await getM5Client();
      const worldLock = createWorldLock(navigator.locks);
      lastM5WorldId = state.worldId;
      window.localStorage.setItem('shinobi:m5-world', lastM5WorldId);
      mode = 'm5';
      disposeApp();
      root.replaceChildren();
      disposeM5View = mountM5Playtest(root, client, state, () => {
        disposeM5View();
        m5Client?.close();
        m5Client = null;
        mode = 'm2';
        renderM2();
      }, worldLock);
    } catch (error) {
      setStatus(localizeM5Text('m5.entry.unavailable', { message: describeM5Error(error) }), 'bad');
    } finally {
      createButton.disabled = false;
      loadButton.disabled = false;
      migrateButton.disabled = false;
    }
  };

  createButton.addEventListener('click', () => void enterM5(async () => {
    const professionId = professionSelect.value === '' ? null : professionSelect.value;
    return (await getM5Client()).create(seedInput.value, professionId);
  }));
  loadButton.addEventListener('click', () => void enterM5(() => {
    const worldId = worldInput.value.trim();
    if (!worldId) throw new Error(localizeM5Text('m5.entry.needWorldId'));
    return getM5Client().then((client) => client.load(worldId));
  }));
  migrateButton.addEventListener('click', () => void enterM5(() => {
    const worldId = sourceInput.value.trim();
    if (!worldId) throw new Error(localizeM5Text('m5.entry.needSourceId'));
    return getM5Client().then((client) => client.migrateStored(worldId));
  }));

  root.append(section);
}

function appendM6EntryControls(): void {
  const section = document.createElement('section');
  section.className = 'card m6-entry';
  section.setAttribute('aria-labelledby', 'm6-entry-heading');
  section.dataset.testid = 'm6-entry';

  const heading = document.createElement('h2');
  heading.id = 'm6-entry-heading';
  heading.textContent = localizeM6Text('m6.entry.heading');
  section.append(heading);

  const seedLabel = document.createElement('label');
  seedLabel.className = 'seed-field';
  const seedInput = document.createElement('input');
  seedInput.dataset.testid = 'm6-seed';
  seedInput.type = 'text';
  seedInput.value = 'm6-campaign-1';
  seedInput.autocomplete = 'off';
  seedLabel.append(localizeM6Text('m6.entry.seedLabel'), seedInput);
  section.append(seedLabel);

  const worldLabel = document.createElement('label');
  worldLabel.className = 'seed-field';
  const worldInput = document.createElement('input');
  worldInput.dataset.testid = 'm6-world-id';
  worldInput.type = 'text';
  worldInput.value = lastM6WorldId;
  worldInput.autocomplete = 'off';
  worldLabel.append(localizeM6Text('m6.entry.worldLabel'), worldInput);
  section.append(worldLabel);

  const sourceLabel = document.createElement('label');
  sourceLabel.className = 'seed-field';
  const sourceInput = document.createElement('input');
  sourceInput.dataset.testid = 'm6-source-world-id';
  sourceInput.type = 'text';
  sourceInput.autocomplete = 'off';
  sourceLabel.append(localizeM6Text('m6.entry.sourceLabel'), sourceInput);
  section.append(sourceLabel);

  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  const createButton = document.createElement('button');
  createButton.dataset.testid = 'm6-create';
  createButton.textContent = localizeM6Text('m6.entry.create');
  const loadButton = document.createElement('button');
  loadButton.dataset.testid = 'm6-load';
  loadButton.textContent = localizeM6Text('m6.entry.open');
  const migrateButton = document.createElement('button');
  migrateButton.dataset.testid = 'm6-migrate';
  migrateButton.textContent = localizeM6Text('m6.entry.migrate');
  buttons.append(createButton, loadButton, migrateButton);
  section.append(buttons);

  const status = document.createElement('p');
  status.dataset.testid = 'm6-entry-status';
  status.dataset.tone = 'idle';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = localizeM6Text('m6.entry.initialStatus');
  section.append(status);

  const setStatus = (text: string, tone: 'idle' | 'good' | 'bad'): void => {
    status.textContent = text;
    status.dataset.tone = tone;
  };
  const enterM6 = async (action: () => Promise<M6WorldState>): Promise<void> => {
    if (mode !== 'm2') return;
    createButton.disabled = true;
    loadButton.disabled = true;
    migrateButton.disabled = true;
    setStatus(localizeM6Text('m6.entry.opening'), 'idle');
    try {
      const state = await action();
      const { mountM6Playtest } = await import('./m6View');
      const client = await getM6Client();
      rememberM6World(state.worldId);
      mode = 'm6';
      disposeApp();
      root.replaceChildren();
      disposeM6View = mountM6Playtest(root, client, state, () => {
        disposeM6View();
        m6Client?.close();
        m6Client = null;
        mode = 'm2';
        renderM2();
      }, onM6WorldActivated);
    } catch (error) {
      setStatus(localizeM6Text('m6.entry.unavailable', { message: describeM6Error(error) }), 'bad');
    } finally {
      createButton.disabled = false;
      loadButton.disabled = false;
      migrateButton.disabled = false;
    }
  };

  createButton.addEventListener('click', () => void enterM6(() => {
    return getM6Client().then((client) => client.create(seedInput.value));
  }));
  loadButton.addEventListener('click', () => void enterM6(() => {
    const worldId = worldInput.value.trim();
    if (!worldId) throw new Error(localizeM6Text('m6.entry.needWorldId'));
    return getM6Client().then((client) => client.load(worldId));
  }));
  migrateButton.addEventListener('click', () => void enterM6(() => {
    const worldId = sourceInput.value.trim();
    if (!worldId) throw new Error(localizeM6Text('m6.entry.needSourceId'));
    return getM6Client().then((client) => client.migrateStored(worldId));
  }));

  root.append(section);
}

function appendM7EntryControls(): void {
  const section = document.createElement('section');
  section.className = 'card m6-entry m7-entry';
  section.setAttribute('aria-labelledby', 'm7-entry-heading');
  section.dataset.testid = 'm7-entry';

  const heading = document.createElement('h2');
  heading.id = 'm7-entry-heading';
  heading.textContent = localizeM7Text('m7.entry.heading');
  section.append(heading);

  const seedLabel = document.createElement('label');
  seedLabel.className = 'seed-field';
  const seedInput = document.createElement('input');
  seedInput.dataset.testid = 'm7-seed';
  seedInput.type = 'text';
  seedInput.value = 'm7-campaign-1';
  seedInput.autocomplete = 'off';
  seedLabel.append(localizeM7Text('m7.entry.seedLabel'), seedInput);
  section.append(seedLabel);

  const worldLabel = document.createElement('label');
  worldLabel.className = 'seed-field';
  const worldInput = document.createElement('input');
  worldInput.dataset.testid = 'm7-world-id';
  worldInput.type = 'text';
  worldInput.value = lastM7WorldId;
  worldInput.autocomplete = 'off';
  worldLabel.append(localizeM7Text('m7.entry.worldLabel'), worldInput);
  section.append(worldLabel);

  const sourceLabel = document.createElement('label');
  sourceLabel.className = 'seed-field';
  const sourceInput = document.createElement('input');
  sourceInput.dataset.testid = 'm7-source-world-id';
  sourceInput.type = 'text';
  sourceInput.autocomplete = 'off';
  sourceLabel.append(localizeM7Text('m7.entry.sourceLabel'), sourceInput);
  section.append(sourceLabel);

  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  const createButton = document.createElement('button');
  createButton.dataset.testid = 'm7-create';
  createButton.textContent = localizeM7Text('m7.entry.create');
  const loadButton = document.createElement('button');
  loadButton.dataset.testid = 'm7-load';
  loadButton.textContent = localizeM7Text('m7.entry.open');
  const migrateButton = document.createElement('button');
  migrateButton.dataset.testid = 'm7-migrate';
  migrateButton.textContent = localizeM7Text('m7.entry.migrate');
  buttons.append(createButton, loadButton, migrateButton);
  section.append(buttons);

  const status = document.createElement('p');
  status.dataset.testid = 'm7-entry-status';
  status.dataset.tone = 'idle';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = localizeM7Text('m7.entry.initialStatus');
  section.append(status);

  const setStatus = (text: string, tone: 'idle' | 'good' | 'bad'): void => {
    status.textContent = text;
    status.dataset.tone = tone;
  };
  const enterM7 = async (action: () => Promise<M7WorldState>): Promise<void> => {
    if (mode !== 'm2') return;
    createButton.disabled = true;
    loadButton.disabled = true;
    migrateButton.disabled = true;
    setStatus(localizeM7Text('m7.entry.opening'), 'idle');
    try {
      const state = await action();
      const { mountM7Playtest } = await import('./m7View');
      const client = await getM7Client();
      rememberM7World(state.worldId);
      mode = 'm7';
      disposeApp();
      root.replaceChildren();
      disposeM7View = mountM7Playtest(root, client, state, () => {
        disposeM7View();
        m7Client?.close();
        m7Client = null;
        mode = 'm2';
        renderM2();
      }, onM7WorldActivated);
    } catch (error) {
      setStatus(localizeM7Text('m7.entry.unavailable', { message: describeM7Error(error) }), 'bad');
    } finally {
      createButton.disabled = false;
      loadButton.disabled = false;
      migrateButton.disabled = false;
    }
  };

  createButton.addEventListener('click', () => void enterM7(() => {
    return getM7Client().then((client) => client.create(seedInput.value));
  }));
  loadButton.addEventListener('click', () => void enterM7(() => {
    const worldId = worldInput.value.trim();
    if (!worldId) throw new Error(localizeM7Text('m7.entry.needWorldId'));
    return getM7Client().then((client) => client.load(worldId));
  }));
  migrateButton.addEventListener('click', () => void enterM7(() => {
    const worldId = sourceInput.value.trim();
    if (!worldId) throw new Error(localizeM7Text('m7.entry.needSourceId'));
    return getM7Client().then((client) => client.migrateStored(worldId));
  }));

  root.append(section);
}

function appendM8EntryControls(): void {
  const section = document.createElement('section');
  section.className = 'card m6-entry m7-entry m8-entry';
  section.setAttribute('aria-labelledby', 'm8-entry-heading');
  section.dataset.testid = 'm8-entry';

  const heading = document.createElement('h2');
  heading.id = 'm8-entry-heading';
  heading.textContent = localizeM8Text('m8.entry.heading');
  section.append(heading);

  const seedLabel = document.createElement('label');
  seedLabel.className = 'seed-field';
  const seedInput = document.createElement('input');
  seedInput.dataset.testid = 'm8-seed';
  seedInput.type = 'text';
  seedInput.value = 'm8-campaign-1';
  seedInput.autocomplete = 'off';
  seedLabel.append(localizeM8Text('m8.entry.seedLabel'), seedInput);
  section.append(seedLabel);

  const historyLabel = document.createElement('label');
  historyLabel.className = 'seed-field';
  const historySelect = document.createElement('select');
  historySelect.dataset.testid = 'm8-historical-start';
  for (const optionSpec of m8HistoricalStartOptions()) {
    const option = document.createElement('option');
    option.value = optionSpec.value;
    option.textContent = optionSpec.label;
    historySelect.append(option);
  }
  historySelect.value = '0';
  historyLabel.append(localizeM8Text('m8.entry.historicalStartLabel'), historySelect);
  section.append(historyLabel);

  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  const createButton = document.createElement('button');
  createButton.type = 'button';
  createButton.dataset.testid = 'm8-create';
  createButton.textContent = localizeM8Text('m8.entry.create');
  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.dataset.testid = 'm8-cancel-create';
  cancelButton.textContent = localizeM8Text('m8.entry.cancel');
  const importButton = document.createElement('button');
  importButton.type = 'button';
  importButton.dataset.testid = 'm8-import';
  importButton.textContent = localizeM8Text('m8.entry.import');
  buttons.append(createButton, cancelButton, importButton);
  section.append(buttons);

  const createReason = document.createElement('p');
  createReason.className = 'action-reason m6-reason';
  createReason.dataset.testid = 'm8-create-reason';
  createReason.setAttribute('id', 'm8-create-reason');
  createButton.setAttribute('aria-describedby', 'm8-create-reason');
  const cancelReason = document.createElement('p');
  cancelReason.className = 'action-reason m6-reason';
  cancelReason.dataset.testid = 'm8-cancel-create-reason';
  cancelReason.setAttribute('id', 'm8-cancel-create-reason');
  cancelButton.setAttribute('aria-describedby', 'm8-cancel-create-reason');
  const importReason = document.createElement('p');
  importReason.className = 'action-reason m6-reason';
  importReason.dataset.testid = 'm8-import-reason';
  importReason.setAttribute('id', 'm8-import-reason');
  importButton.setAttribute('aria-describedby', 'm8-import-reason');
  section.append(createReason, cancelReason, importReason);

  const progress = document.createElement('p');
  progress.dataset.testid = 'm8-create-progress';
  progress.setAttribute('aria-live', 'polite');
  progress.textContent = localizeM8Text('m8.historicalStart.idle');
  section.append(progress);

  const status = document.createElement('p');
  status.dataset.testid = 'm8-entry-status';
  status.dataset.tone = 'idle';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = localizeM8Text('m8.entry.initialStatus');
  section.append(status);

  const importFileInput = document.createElement('input');
  importFileInput.type = 'file';
  importFileInput.accept = '.gz,.shinobi,.json,application/gzip,application/json';
  importFileInput.className = 'm6-visually-hidden';
  importFileInput.dataset.testid = 'm8-import-file';
  importFileInput.setAttribute('aria-label', localizeM8Text('m8.entry.importFileLabel'));
  section.append(importFileInput);

  const storedHeading = document.createElement('h3');
  storedHeading.textContent = localizeM8Text('m8.entry.storedHeading');
  const storedRefresh = document.createElement('button');
  storedRefresh.type = 'button';
  storedRefresh.dataset.testid = 'm8-stored-refresh';
  storedRefresh.textContent = localizeM8Text('m8.entry.refreshStored');
  const storedList = document.createElement('div');
  storedList.dataset.testid = 'm8-stored-list';
  section.append(storedHeading, storedRefresh, storedList);

  let creating = false;
  let importing = false;
  let activeCreateId: string | null = null;
  let createSequence = 0;

  const setStatus = (text: string, tone: 'idle' | 'good' | 'bad' | 'warn'): void => {
    status.textContent = text;
    status.dataset.tone = tone;
  };

  const updateControls = (): void => {
    const locked = creating || importing;
    createButton.disabled = locked;
    cancelButton.disabled = !creating;
    importButton.disabled = locked;
    createReason.textContent = creating ? localizeM8Text('m8.entry.opening') : '';
    cancelReason.textContent = creating ? '' : localizeM8Text('m8.historicalStart.reason.cancelIdle');
    importReason.textContent = importing ? localizeM8Text('m8.entry.importing') : '';
  };

  const openStored = async (worldId: string, branchId: string): Promise<void> => {
    if (mode !== 'm2') return;
    try {
      const client = await getM8Client();
      const state = await client.load(worldId, branchId);
      await enterM8(state, branchId);
    } catch (error) {
      setStatus(localizeM8Text('m8.entry.unavailable', { message: describeM8Error(error) }), 'bad');
    }
  };

  const refreshStored = async (): Promise<void> => {
    try {
      const client = await getM8Client();
      const items = await client.listStored();
      if (items.length === 0) {
        const empty = document.createElement('p');
        empty.dataset.testid = 'm8-stored-empty';
        empty.textContent = localizeM8Text('m8.entry.storedEmpty');
        storedList.replaceChildren(empty);
        return;
      }
      const rows = items.map((item) => {
        const row = document.createElement('div');
        row.className = 'm6-block';
        row.dataset.testid = 'm8-stored-row';
        row.dataset.worldId = item.worldId;
        row.dataset.branchId = item.branchId;
        const label = document.createElement('p');
        label.textContent = localizeM8Text('m8.entry.storedRow', {
          month: item.monthIndex,
          revision: item.revision,
          branch: item.branchId === 'main'
            ? localizeM8Text('m8.branches.mainLabel')
            : localizeM8Text('m8.entry.storedDerivedBranch'),
        });
        const openButton = document.createElement('button');
        openButton.type = 'button';
        openButton.dataset.testid = 'm8-stored-open';
        openButton.dataset.worldId = item.worldId;
        openButton.dataset.branchId = item.branchId;
        openButton.textContent = localizeM8Text('m8.entry.storedOpen');
        openButton.addEventListener('click', () => {
          void openStored(item.worldId, item.branchId);
        });
        row.append(label, openButton);
        return row;
      });
      storedList.replaceChildren(...rows);
    } catch (error) {
      setStatus(localizeM8Text('m8.entry.unavailable', { message: describeM8Error(error) }), 'bad');
    }
  };

  const enterM8 = async (state: M8WorldState, branchId: string): Promise<void> => {
    if (mode !== 'm2') return;
    const { mountM8Playtest } = await import('./m8View');
    const client = await getM8Client();
    rememberM8World(state.worldId);
    mode = 'm8';
    disposeApp();
    root.replaceChildren();
    const worldLock = createWorldLock(navigator.locks);
    disposeM8View = mountM8Playtest(root, client, state, {
      branchId,
      worldLock,
      onWorldActivated: onM8WorldActivated,
      onBack: () => {
        disposeM8View();
        m8Client?.close();
        m8Client = null;
        mode = 'm2';
        renderM2();
      },
    });
  };

  const runImport = async (file: { arrayBuffer(): Promise<ArrayBuffer> }): Promise<void> => {
    if (mode !== 'm2' || importing || creating) return;
    importing = true;
    updateControls();
    try {
      const base64 = await m8FileToBase64(file);
      const client = await getM8Client();
      setStatus(localizeM8Text('m8.entry.importing'), 'idle');
      const imported = await client.importPortable(base64);
      setStatus(localizeM8Text('m8.entry.created', {
        month: imported.clock.monthIndex,
        revision: imported.revision,
      }), 'good');
      await enterM8(imported, 'main');
    } catch (error) {
      setStatus(localizeM8Text('m8.entry.importFailed', { message: describeM8Error(error) }), 'bad');
    } finally {
      importing = false;
      updateControls();
    }
  };

  createButton.addEventListener('click', () => {
    void (async () => {
      if (mode !== 'm2' || creating) return;
      const seed = seedInput.value.trim();
      const months = m8HistoricalStartMonthsFromValue(historySelect.value);
      if (seed.length === 0) {
        setStatus(localizeM8Text('m8.entry.needSeed'), 'bad');
        return;
      }
      if (months === null) {
        setStatus(localizeM8Text('m8.historicalStart.reason.notMenu'), 'bad');
        return;
      }
      creating = true;
      createSequence += 1;
      const commandId = m8CreateCommandId(seed, months, createSequence);
      activeCreateId = commandId;
      updateControls();
      progress.textContent = localizeM8Text('m8.entry.creatingProgress', {
        completed: 0,
        total: months,
        revision: 0,
        monthIndex: 0,
      });
      setStatus(localizeM8Text('m8.entry.opening'), 'idle');
      try {
        const client = await getM8Client();
        const result = await client.create(
          seed,
          undefined,
          months,
          (update) => {
            progress.textContent = localizeM8Text('m8.entry.creatingProgress', {
              completed: update.completedMonths,
              total: update.totalMonths,
              revision: update.revision,
              monthIndex: update.monthIndex,
            });
          },
          commandId,
        );
        if (isM8CreateCancelled(result)) {
          const text = localizeM8Text('m8.entry.cancelled', {
            completed: result.monthsCompleted,
            total: result.totalMonths,
          });
          progress.textContent = text;
          setStatus(text, 'warn');
          await refreshStored();
        } else {
          const text = localizeM8Text('m8.entry.created', {
            month: result.clock.monthIndex,
            revision: result.revision,
          });
          progress.textContent = text;
          setStatus(text, 'good');
          await enterM8(result, 'main');
        }
      } catch (error) {
        setStatus(localizeM8Text('m8.entry.unavailable', { message: describeM8Error(error) }), 'bad');
      } finally {
        creating = false;
        activeCreateId = null;
        updateControls();
      }
    })();
  });

  cancelButton.addEventListener('click', () => {
    if (!creating || activeCreateId === null) return;
    const commandId = activeCreateId;
    setStatus(localizeM8Text('m8.entry.cancelling'), 'idle');
    void getM8Client().then((client) => client.cancel(commandId)).catch((error: unknown) => {
      setStatus(localizeM8Text('m8.entry.unavailable', { message: describeM8Error(error) }), 'bad');
    });
  });

  storedRefresh.addEventListener('click', () => {
    void refreshStored();
  });

  importButton.addEventListener('click', () => {
    if (creating || importing) return;
    importFileInput.click();
  });

  importFileInput.addEventListener('change', () => {
    const file = importFileInput.files?.[0] ?? null;
    if (file === null) return;
    void (async () => {
      try {
        await runImport(file);
      } finally {
        importFileInput.value = '';
      }
    })();
  });

  updateControls();
  root.append(section);
}

function appendM9EntryControls(): void {
  const section = document.createElement('section');
  section.className = 'card m6-entry m7-entry m8-entry m9-entry';
  section.setAttribute('aria-labelledby', 'm9-entry-heading');
  section.dataset.testid = 'm9-entry';

  const heading = document.createElement('h2');
  heading.id = 'm9-entry-heading';
  heading.textContent = localizeM9Text('m9.entry.heading');
  section.append(heading);

  const description = document.createElement('p');
  description.textContent = localizeM9Text('m9.entry.initialStatus');
  section.append(description);

  const openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.dataset.testid = 'm9-entry-open';
  openButton.textContent = localizeM9Text('m9.entry.open');
  section.append(openButton);

  const status = document.createElement('p');
  status.dataset.testid = 'm9-entry-status';
  status.dataset.tone = 'idle';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = localizeM9Text('m9.entry.initialStatus');
  section.append(status);

  const setStatus = (text: string, tone: 'idle' | 'good' | 'bad'): void => {
    status.textContent = text;
    status.dataset.tone = tone;
  };

  openButton.addEventListener('click', () => {
    void (async () => {
      if (mode !== 'm2') return;
      openButton.disabled = true;
      setStatus(localizeM9Text('m9.entry.opening'), 'idle');
      try {
        const client = await getM9Client();
        const { mountM9Extensions } = await import('./m9View');
        mode = 'm9';
        disposeApp();
        root.replaceChildren();
        disposeM9View = mountM9Extensions(root, client, {
          onBack: () => {
            disposeM9View();
            disposeM9View = () => undefined;
            m9Client?.close();
            m9Client = null;
            mode = 'm2';
            renderM2();
          },
        });
      } catch (error) {
        setStatus(localizeM9Text('m9.entry.unavailable', { message: describeM9Error(error) }), 'bad');
      } finally {
        openButton.disabled = false;
      }
    })();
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
  localizeUiDom(section);
}

async function advanceM3(client: M3EngineClient): Promise<void> {
  await client.advance('important-events');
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
  app = createApp();
  disposeApp = mountDiagnosticApp(root, app);
  appendM3EntryControls();
  appendM4EntryControls();
  appendM5EntryControls();
  appendM6EntryControls();
  appendM7EntryControls();
  appendM8EntryControls();
  appendM9EntryControls();
}

window.addEventListener('beforeunload', () => {
  disposeApp();
  m3Client?.close();
  disposeM4View();
  m4Client?.close();
  disposeM5View();
  m5Client?.close();
  disposeM6View();
  m6Client?.close();
  disposeM7View();
  m7Client?.close();
  disposeM8View();
  m8Client?.close();
  disposeM9View();
  m9Client?.close();
  store.close();
});

renderM2();
