import type { DiagnosticApp, DiagnosticState } from './diagnosticApp';

const TEMPLATE = `
  <header>
    <h1>Shinobi Chronicles</h1>
    <p class="subtitle">M0 deterministic engine diagnostic</p>
  </header>
  <section class="controls" aria-label="World controls">
    <label class="seed-field">Seed
      <input id="seed" data-testid="seed" type="text" maxlength="128" value="m0-diagnostic" autocomplete="off" />
    </label>
    <div class="buttons">
      <button data-action="create" data-testid="create">Create world</button>
      <label class="seed-field">Months
        <input id="months" data-testid="months" type="number" min="1" max="600" step="1" value="12" />
      </label>
      <button data-action="advance" data-testid="advance">Advance</button>
      <button data-action="cancel" data-testid="cancel">Cancel</button>
      <button data-action="save" data-testid="save">Save</button>
      <button data-action="export" data-testid="export">Export</button>
      <label class="seed-field">Import
        <input id="import" data-testid="import" type="file" accept="application/json,.json" />
      </label>
    </div>
    <p class="status" data-testid="status" data-tone="idle" role="status" aria-live="polite"></p>
    <p class="lock-state" data-testid="lock-state" data-lock="none">No timeline selected.</p>
    <p class="progress-label" data-testid="progress-label">Idle</p>
    <progress data-testid="progress-bar" max="1" value="0"></progress>
  </section>
  <div class="grid">
    <section class="card">
      <h2>World</h2>
      <dl class="facts">
        <dt>World id</dt><dd data-testid="summary-world">Not loaded</dd>
        <dt>Seed</dt><dd data-testid="summary-seed">Not loaded</dd>
        <dt>Revision</dt><dd data-testid="summary-revision">0</dd>
        <dt>Calendar</dt><dd data-testid="summary-calendar">Year 1, Month 1</dd>
        <dt>Ticks</dt><dd data-testid="summary-ticks">0</dd>
        <dt>Last pulse</dt><dd data-testid="summary-pulse">0</dd>
        <dt>State hash</dt><dd data-testid="summary-hash">Not loaded</dd>
        <dt>Content hash</dt><dd data-testid="summary-content-hash">Not loaded</dd>
      </dl>
    </section>
    <section class="card">
      <h2>Saved worlds</h2>
      <ul class="saved" data-testid="saved-worlds"></ul>
      <button data-action="load-latest" data-testid="load-latest">Load newest save</button>
    </section>
  </div>
  <section class="card log-card">
    <h2>Recent events</h2>
    <ol class="events" data-testid="events"></ol>
  </section>
  <section class="card log-card">
    <h2>Activity log</h2>
    <ol class="log" data-testid="log"></ol>
  </section>
  <footer>
    Advance is cancellable at committed month boundaries. Saves use validated
    indexedDB archives with a previous-head checkpoint. <kbd>Ctrl</kbd>+<kbd>Enter</kbd>
    advances from the seed field. M0 diagnostic only; no gameplay yet.
  </footer>
`;

function element<T extends HTMLElement>(root: ParentNode, testId: string): T {
  const found = root.querySelector<T>(`[data-testid="${testId}"]`);
  if (!found) throw new Error(`Missing element: ${testId}`);
  return found;
}

function setText(root: ParentNode, testId: string, text: string): void {
  element(root, testId).textContent = text;
}

function lockLabel(lockState: DiagnosticState['lockState']): string {
  switch (lockState) {
    case 'owned':
      return 'Writable: this tab owns the active timeline.';
    case 'locked':
      return 'Read-only: another tab owns the active timeline.';
    case 'unavailable':
      return 'Read-only: timeline locking is unavailable in this browser.';
    case 'none':
      return 'No timeline selected.';
  }
}

export function mountDiagnosticApp(root: HTMLElement, app: DiagnosticApp): () => void {
  root.innerHTML = TEMPLATE;

  const seed = element<HTMLInputElement>(root, 'seed');
  const months = element<HTMLInputElement>(root, 'months');
  const fileInput = element<HTMLInputElement>(root, 'import');
  const status = element<HTMLElement>(root, 'status');
  const progressBar = element<HTMLProgressElement>(root, 'progress-bar');
  const button = (action: string): HTMLButtonElement => {
    const found = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (!found) throw new Error(`Missing button: ${action}`);
    return found;
  };

  const onCreate = (): void => {
    void app.createWorld(seed.value);
  };
  const onAdvance = (): void => {
    void app.advance(Number(months.value));
  };
  const onCancel = (): void => {
    app.cancelActive();
  };
  const onSave = (): void => {
    void app.saveWorld();
  };
  const onLoadLatest = (): void => {
    const latest = app.getState().savedWorlds[0];
    if (latest) void app.loadWorld(latest.worldId);
  };
  const onExport = async (): Promise<void> => {
    const text = await app.exportWorld();
    if (!text) return;
    const summary = app.getState().summary;
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `shinobi-${summary?.worldId ?? 'world'}-r${summary?.revision ?? 0}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const onImport = (): void => {
    const file = fileInput.files?.[0];
    if (!file) return;
    fileInput.value = '';
    void app.importFile(file);
  };
  const onKeydown = (event: KeyboardEvent): void => {
    if (event.ctrlKey && event.key === 'Enter') onAdvance();
  };

  button('create').addEventListener('click', onCreate);
  button('advance').addEventListener('click', onAdvance);
  button('cancel').addEventListener('click', onCancel);
  button('save').addEventListener('click', onSave);
  button('load-latest').addEventListener('click', onLoadLatest);
  button('export').addEventListener('click', () => void onExport());
  fileInput.addEventListener('change', () => void onImport());
  seed.addEventListener('keydown', onKeydown);

  const render = (state: DiagnosticState): void => {
    const { summary, progress, status: notice, busy, readOnly } = state;
    status.textContent = notice.text;
    status.dataset.tone = notice.tone;

    const lockState = element<HTMLElement>(root, 'lock-state');
    lockState.textContent = lockLabel(state.lockState);
    lockState.dataset.lock = state.lockState;

    progressBar.max = progress?.totalMonths ?? 1;
    progressBar.value = progress?.completedMonths ?? 0;
    setText(
      root,
      'progress-label',
      progress
        ? `${progress.completedMonths} / ${progress.totalMonths} months`
        : busy
          ? 'Working…'
          : 'Idle',
    );

    setText(root, 'summary-world', summary?.worldId ?? 'Not loaded');
    setText(root, 'summary-seed', summary?.seed ?? 'Not loaded');
    setText(root, 'summary-revision', String(summary?.revision ?? 0));
    setText(root, 'summary-calendar', summary?.calendar.label ?? 'Year 1, Month 1');
    setText(root, 'summary-ticks', String(summary?.tickCount ?? 0));
    setText(root, 'summary-pulse', String(summary?.lastPulse ?? 0));
    setText(root, 'summary-hash', summary?.hash ?? 'Not loaded');
    setText(root, 'summary-content-hash', summary?.contentHash ?? 'Not loaded');

    button('create').disabled = busy;
    button('advance').disabled = busy || !summary || readOnly;
    button('cancel').disabled = !state.activeCommandId || !busy;
    button('save').disabled = busy || !summary || readOnly;
    button('export').disabled = busy || !summary;
    button('load-latest').disabled = busy || state.savedWorlds.length === 0;
    fileInput.disabled = busy;
    seed.disabled = busy;
    months.disabled = busy;

    const savedList = element<HTMLUListElement>(root, 'saved-worlds');
    savedList.replaceChildren();
    if (state.savedWorlds.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No local saves yet.';
      savedList.append(empty);
    }
    for (const world of state.savedWorlds) {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${world.worldId} · revision ${world.revision}`;
      const load = document.createElement('button');
      load.textContent = 'Load';
      load.disabled = busy;
      load.dataset.worldId = world.worldId;
      load.addEventListener('click', () => void app.loadWorld(world.worldId));
      item.append(label, load);
      savedList.append(item);
    }

    const eventList = element<HTMLOListElement>(root, 'events');
    eventList.replaceChildren();
    if (state.events.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No committed events yet.';
      eventList.append(empty);
    }
    for (const event of [...state.events].reverse()) {
      const item = document.createElement('li');
      item.textContent = `#${event.sequence} · Year ${event.payload.year}, Month ${event.payload.month} · ${event.type} · pulse ${event.payload.pulse}`;
      eventList.append(item);
    }

    const logList = element<HTMLOListElement>(root, 'log');
    logList.replaceChildren();
    for (const entry of state.log) {
      const item = document.createElement('li');
      item.className = `tone-${entry.tone}`;
      item.textContent = entry.text;
      logList.append(item);
    }
  };

  const unsubscribe = app.subscribe(render);
  render(app.getState());
  void app.initialize();

  return () => {
    unsubscribe();
    app.dispose();
  };
}
