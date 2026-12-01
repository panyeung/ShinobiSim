import type { DiagnosticApp, DiagnosticState } from './diagnosticApp';

const TEMPLATE = `
  <header>
    <h1>Shinobi Chronicles</h1>
    <p class="subtitle">M1 autonomous character simulation · debug/omniscient inspector</p>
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
      <button data-action="resume" data-testid="resume" aria-label="Resume paused advance">Resume</button>
      <button data-action="cancel" data-testid="cancel">Cancel</button>
      <button data-action="save" data-testid="save">Save</button>
      <button data-action="export" data-testid="export">Export</button>
      <label class="seed-field">Import
        <input id="import" data-testid="import" type="file" accept="application/json,.json" />
      </label>
      <button data-action="migrate-import" data-testid="migrate-import" hidden>Migrate imported archive</button>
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
  <div class="grid">
    <section class="card" aria-labelledby="roster-heading">
      <h2 id="roster-heading">Character roster <span class="debug-label">DEBUG / OMNISCIENT</span></h2>
      <ul class="roster" data-testid="character-roster"></ul>
    </section>
    <section class="card" aria-labelledby="inspector-heading">
      <h2 id="inspector-heading">Character inspector <span class="debug-label" data-testid="debug-omniscient-label">DEBUG / OMNISCIENT</span></h2>
      <div data-testid="character-inspector" tabindex="0"><p class="empty">Create or load an M1 world.</p></div>
    </section>
  </div>
  <section class="card" aria-labelledby="scenario-heading">
    <h2 id="scenario-heading">M2 scenario controls <span class="debug-label">DEBUG / OMNISCIENT</span></h2>
    <p class="focus-state" data-testid="focus-state" data-focus="none" role="status" aria-live="polite">Observer mode</p>
    <div class="buttons">
      <button data-action="clear-focus" data-testid="clear-focus">Return to observer</button>
    </div>
    <p class="action-reason" data-testid="clear-focus-reason" hidden></p>
    <fieldset class="scenario-form" data-testid="birth-controls">
      <legend>Explicit birth</legend>
      <label class="scenario-field">Template
        <select data-testid="birth-template"></select>
      </label>
      <label class="scenario-field">Location
        <select data-testid="birth-location"></select>
      </label>
      <label class="scenario-field">Biological parents
        <select data-testid="birth-biological" multiple size="3" aria-describedby="birth-biological-hint"></select>
      </label>
      <span class="field-hint" id="birth-biological-hint">Select up to two living characters.</span>
      <label class="scenario-field">Social parents
        <select data-testid="birth-social" multiple size="3" aria-describedby="birth-social-hint"></select>
      </label>
      <span class="field-hint" id="birth-social-hint">Select up to four living characters; parent lists may be empty.</span>
      <div class="buttons">
        <button data-action="create-birth" data-testid="create-birth">Create birth</button>
      </div>
      <p class="action-reason" data-testid="birth-reason" hidden></p>
    </fieldset>
    <fieldset class="scenario-form" data-testid="teaching-controls">
      <legend>Start teaching</legend>
      <label class="scenario-field">Teacher
        <select data-testid="teaching-teacher"></select>
      </label>
      <label class="scenario-field">Learner
        <select data-testid="teaching-learner"></select>
      </label>
      <label class="scenario-field">Skill
        <select data-testid="teaching-skill"></select>
      </label>
      <div class="buttons">
        <button data-action="start-teaching" data-testid="start-teaching">Start teaching</button>
      </div>
      <p class="action-reason" data-testid="teaching-reason" hidden></p>
    </fieldset>
  </section>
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
    IndexedDB archives with previous-head checkpoints. <kbd>Ctrl</kbd>+<kbd>Enter</kbd>
    advances from the seed field. The character inspector exposes objective debug evidence.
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

/** Text reason shared by the M2 write controls, or an empty string when writable. */
function writeBlockReason(state: DiagnosticState): string {
  if (!state.summary) return 'Create or load a world first.';
  if (!state.readOnly) return '';
  return state.lockState === 'locked'
    ? 'Read-only: another tab owns the active timeline.'
    : 'Read-only: timeline locking is unavailable in this browser.';
}

function selectedValues(select: HTMLSelectElement): string[] {
  return Array.from(select.selectedOptions, (option) => option.value);
}

/**
 * Rebuilds a select only when its option set changes, and carries the user's
 * previous selection forward so a refresh never silently rewrites the form.
 */
function syncOptions(select: HTMLSelectElement, values: readonly { value: string; label: string }[]): void {
  const previous = new Set(selectedValues(select));
  const previousValue = select.value;
  select.replaceChildren(
    ...values.map(({ value, label }) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    }),
  );
  if (select.multiple) {
    for (const option of Array.from(select.options)) option.selected = previous.has(option.value);
    return;
  }
  if (values.some((item) => item.value === previousValue)) select.value = previousValue;
}

function setReason(element: HTMLElement, reason: string): void {
  element.textContent = reason;
  element.hidden = reason.length === 0;
}

export function mountDiagnosticApp(root: HTMLElement, app: DiagnosticApp): () => void {
  root.innerHTML = TEMPLATE;

  const seed = element<HTMLInputElement>(root, 'seed');
  const months = element<HTMLInputElement>(root, 'months');
  const fileInput = element<HTMLInputElement>(root, 'import');
  const migrateImportButton = element<HTMLButtonElement>(root, 'migrate-import');
  const birthTemplate = element<HTMLSelectElement>(root, 'birth-template');
  const birthLocation = element<HTMLSelectElement>(root, 'birth-location');
  const birthBiological = element<HTMLSelectElement>(root, 'birth-biological');
  const birthSocial = element<HTMLSelectElement>(root, 'birth-social');
  const teachingTeacher = element<HTMLSelectElement>(root, 'teaching-teacher');
  const teachingLearner = element<HTMLSelectElement>(root, 'teaching-learner');
  const teachingSkill = element<HTMLSelectElement>(root, 'teaching-skill');
  const clearFocusButton = element<HTMLButtonElement>(root, 'clear-focus');
  const createBirthButton = element<HTMLButtonElement>(root, 'create-birth');
  const startTeachingButton = element<HTMLButtonElement>(root, 'start-teaching');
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
  const onResume = (): void => {
    void app.resumeAdvance();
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
  const onMigrateImport = (): void => { void app.migrateImportedLegacyArchive(); };
  const onClearFocus = (): void => { void app.setFocus(null); };
  const onCreateBirth = (): void => {
    void app.createBirth({
      templateId: birthTemplate.value,
      locationId: birthLocation.value,
      biologicalParentIds: selectedValues(birthBiological),
      socialParentIds: selectedValues(birthSocial),
    });
  };
  const syncBirthLocations = (): void => {
    const options = app.getState().characterRoster?.birthOptions
      .find((item) => item.templateId === birthTemplate.value)?.locationIds ?? [];
    syncOptions(birthLocation, options.map((locationId) => ({ value: locationId, label: locationId })));
  };
  const onStartTeaching = (): void => {
    void app.startTeaching({
      teacherId: teachingTeacher.value,
      learnerId: teachingLearner.value,
      skillId: teachingSkill.value,
    });
  };
  const onKeydown = (event: KeyboardEvent): void => {
    if (event.ctrlKey && event.key === 'Enter') onAdvance();
  };

  button('create').addEventListener('click', onCreate);
  button('advance').addEventListener('click', onAdvance);
  button('resume').addEventListener('click', onResume);
  button('cancel').addEventListener('click', onCancel);
  button('save').addEventListener('click', onSave);
  button('load-latest').addEventListener('click', onLoadLatest);
  button('export').addEventListener('click', () => void onExport());
  fileInput.addEventListener('change', () => void onImport());
  migrateImportButton.addEventListener('click', onMigrateImport);
  clearFocusButton.addEventListener('click', onClearFocus);
  createBirthButton.addEventListener('click', onCreateBirth);
  birthTemplate.addEventListener('change', syncBirthLocations);
  startTeachingButton.addEventListener('click', onStartTeaching);
  seed.addEventListener('keydown', onKeydown);

  const render = (state: DiagnosticState): void => {
    const { summary, progress, status: notice, busy, readOnly, pendingAdvance } = state;
    status.textContent = notice.text;
    status.dataset.tone = notice.tone;

    const lockState = element<HTMLElement>(root, 'lock-state');
    lockState.textContent = lockLabel(state.lockState);
    lockState.dataset.lock = state.lockState;

    progressBar.max = progress?.totalMonths ?? pendingAdvance?.monthsRequested ?? 1;
    progressBar.value = progress?.completedMonths ?? pendingAdvance?.monthsCompleted ?? 0;
    setText(
      root,
      'progress-label',
      progress
        ? `${progress.completedMonths} / ${progress.totalMonths} months`
        : pendingAdvance
          ? `Paused after ${pendingAdvance.monthsCompleted} of ${pendingAdvance.monthsRequested} months`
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
    const advanceButton = button('advance');
    advanceButton.disabled = busy || !summary || readOnly || Boolean(pendingAdvance);
    advanceButton.title = pendingAdvance
      ? 'Paused: choose Resume to continue the paused request.'
      : '';
    button('resume').disabled = busy || !pendingAdvance || readOnly;
    button('cancel').disabled = !state.activeCommandId || !busy;
    button('save').disabled = busy || !summary || readOnly;
    button('export').disabled = busy || !summary;
    button('load-latest').disabled = busy || state.savedWorlds.length === 0;
    fileInput.disabled = busy;
    migrateImportButton.hidden = !state.pendingLegacyArchiveText;
    migrateImportButton.disabled = busy || readOnly;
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
      item.dataset.testid = `saved-world-${world.worldId}`;
      const label = document.createElement('span');
      label.dataset.testid = 'compatibility';
      label.textContent = `${world.worldId} · revision ${world.revision} · ${world.compatibility}`;
      item.append(label);
      const migratedTarget = state.savedWorlds.find((candidate) => candidate.migrationSourceWorldId === world.worldId);
      if (migratedTarget) {
        const open = document.createElement('button');
        open.dataset.action = 'open-migrated';
        open.textContent = 'Open migrated world';
        open.disabled = busy;
        open.addEventListener('click', () => void app.loadWorld(migratedTarget.worldId));
        item.append(open);
      }
      if (world.compatibility === 'current') {
        const load = document.createElement('button');
        load.textContent = 'Load';
        load.disabled = busy;
        load.dataset.worldId = world.worldId;
        load.addEventListener('click', () => void app.loadWorld(world.worldId));
        item.append(load);
      } else if (world.compatibility === 'incompatible' && (world.legacyM0 === true || world.legacyM1 === true)) {
        const exportLegacy = document.createElement('button');
        exportLegacy.dataset.action = 'export-legacy';
        exportLegacy.textContent = 'Export legacy backup';
        exportLegacy.disabled = busy;
        exportLegacy.addEventListener('click', () => void downloadBackup(app.exportLegacyWorld(world.worldId), world.worldId, 'legacy'));
        const migrate = document.createElement('button');
        migrate.dataset.action = 'migrate-legacy';
        migrate.textContent = 'Migrate to M2';
        const availability = state.migrationAvailability[world.worldId] ?? 'available';
        const locked = availability !== 'available';
        migrate.disabled = busy || locked;
        if (locked) migrate.setAttribute('aria-describedby', `migration-reason-${world.worldId}`);
        migrate.addEventListener('click', () => void app.migrateLegacyWorld(world.worldId));
        item.append(exportLegacy, migrate);
        if (locked) {
          const reason = document.createElement('span');
          reason.id = `migration-reason-${world.worldId}`;
          reason.className = 'action-reason';
          reason.textContent = availability === 'target_conflict'
            ? 'A different M1 world already uses this identity; the M0 source is preserved.'
            : availability === 'locked'
              ? 'Another tab owns this timeline; close or switch it before migration.'
              : 'Timeline locking is unavailable in this browser; migration is disabled.';
          item.append(reason);
        }
      } else {
        const exportRaw = document.createElement('button');
        exportRaw.dataset.action = 'export-raw-unverified';
        exportRaw.textContent = 'Export raw backup (unverified)';
        exportRaw.disabled = busy;
        exportRaw.addEventListener('click', () => void downloadBackup(app.exportRawBackup(world.worldId), world.worldId, 'raw-unverified'));
        item.append(exportRaw);
        const reason = document.createElement('span');
        reason.className = 'action-reason';
        reason.textContent = world.compatibility === 'incompatible'
          ? 'This save uses an unsupported engine or schema; raw export is unverified and migration is unavailable.'
          : 'M0 archive failed integrity validation; raw export is unverified and migration is unavailable.';
        item.append(reason);
      }
      savedList.append(item);
    }

    const rosterList = element<HTMLUListElement>(root, 'character-roster');
    rosterList.replaceChildren();
    const roster = state.characterRoster;
    const focusId = roster?.focusCharacterId ?? null;
    if (!roster?.characters.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No autonomous characters in this world.';
      rosterList.append(empty);
    }
    for (const character of roster?.characters ?? []) {
      const item = document.createElement('li');
      item.dataset.testid = `roster-${character.characterId}`;
      const entry = document.createElement('span');
      entry.textContent = `${character.characterId} · ${character.status} · ${character.templateId} · age ${character.ageMonths} months · ${character.locationId} · ${character.openGoalCount} open goals`;
      const inspect = document.createElement('button');
      inspect.dataset.characterId = character.characterId;
      inspect.textContent = 'Inspect';
      inspect.setAttribute('aria-pressed', String(state.selectedCharacterId === character.characterId));
      inspect.disabled = busy;
      inspect.addEventListener('click', () => void app.inspectCharacter(character.characterId));
      const controls = document.createElement('div');
      controls.className = 'roster-actions';
      controls.append(inspect);
      if (character.status === 'living') {
        const focus = document.createElement('button');
        focus.dataset.action = 'focus-character';
        focus.dataset.focusCharacterId = character.characterId;
        focus.textContent = focusId === character.characterId ? 'Focused' : 'Focus this character';
        focus.setAttribute('aria-pressed', String(focusId === character.characterId));
        focus.disabled = busy || readOnly || focusId === character.characterId;
        focus.title = focusId === character.characterId ? 'This character is already the inspection focus.' : '';
        focus.addEventListener('click', () => void app.setFocus(character.characterId));
        controls.append(focus);
      } else {
        const note = document.createElement('span');
        note.className = 'action-reason';
        note.textContent = `Deceased at month ${character.deathMonthIndex ?? 'unknown'}; a deceased character cannot be focused.`;
        controls.append(note);
      }
      item.append(entry, controls);
      rosterList.append(item);
    }

    const scenarioReason = writeBlockReason(state);
    setReason(element(root, 'clear-focus-reason'), scenarioReason || (focusId === null ? 'Observer mode is already active.' : ''));
    setReason(element(root, 'birth-reason'), scenarioReason);
    setReason(element(root, 'teaching-reason'), scenarioReason);
    const scenarioLocked = busy || scenarioReason.length > 0;
    clearFocusButton.disabled = scenarioLocked || focusId === null;
    createBirthButton.disabled = scenarioLocked;
    startTeachingButton.disabled = scenarioLocked;
    for (const select of [birthTemplate, birthLocation, birthBiological, birthSocial, teachingTeacher, teachingLearner, teachingSkill]) {
      select.disabled = scenarioLocked;
    }

    const focusState = element<HTMLElement>(root, 'focus-state');
    focusState.textContent = focusId === null ? 'Observer mode' : `Focused: ${focusId}`;
    focusState.dataset.focus = focusId === null ? 'none' : 'character';

    const characterOptions = (roster?.characters ?? [])
      .filter((character) => character.status === 'living')
      .map((character) => ({ value: character.characterId, label: character.characterId }));
    const templateOptions = (roster?.birthOptions ?? [])
      .map(({ templateId }) => ({ value: templateId, label: templateId }));
    const skillOptions = [...new Set((roster?.characters ?? []).flatMap((character) => character.skillIds))]
      .sort()
      .map((skillId) => ({ value: skillId, label: skillId }));
    syncOptions(birthTemplate, templateOptions);
    syncBirthLocations();
    syncOptions(birthBiological, characterOptions);
    syncOptions(birthSocial, characterOptions);
    syncOptions(teachingTeacher, characterOptions);
    syncOptions(teachingLearner, characterOptions);
    syncOptions(teachingSkill, skillOptions);

    const inspector = element<HTMLElement>(root, 'character-inspector');
    inspector.replaceChildren();
    if (state.characterInspector) {
      const view = state.characterInspector;
      const character = view.character;
      const activity = view.activity;
      const teaching = activity && activity.kind === 'teach' ? activity : null;
      const ownParentage = view.parentage.filter((record) => record.childId === character.characterId);
      const children = view.parentage.filter((record) =>
        record.childId !== character.characterId &&
        (record.biologicalParentIds.includes(character.characterId) || record.socialParentIds.includes(character.characterId)));
      const facts = document.createElement('dl');
      const fields: Array<[string, string]> = [
        ['Character', character.characterId], ['Age', `${character.ageMonths} months`],
        ['Location', character.locationId], ['Controller', character.controller],
        ['Status', character.status],
        ['Death record', character.status === 'deceased'
          ? `${character.deathCause ?? 'unknown cause'} at month ${character.deathMonthIndex ?? 'unknown'}`
          : 'Living; no death record'],
        ['Focus', view.focusCharacterId === character.characterId
          ? 'Focused by the observer'
          : view.focusCharacterId === null
            ? 'Observer mode; no character focused'
            : `${view.focusCharacterId} is focused`],
        ['Activity', teaching
          ? `teach ${teaching.targetId} · ${teaching.teacherId} → ${teaching.learnerId} · ${teaching.progress}/${teaching.durationMonths} months · ${teaching.remainingMonths} left`
          : activity?.kind ?? 'Idle'],
        ['Goals', view.goals.filter((goal) => goal.status === 'open').map((goal) => `${goal.kind}: ${goal.targetId} (${goal.progress})`).join('; ') || 'None'],
        ['Biological parents', ownParentage.flatMap((record) => record.biologicalParentIds).join(', ') || 'None recorded'],
        ['Social parents', ownParentage.flatMap((record) => record.socialParentIds).join(', ') || 'None recorded'],
        ['Children', children.map((record) => record.childId).join(', ') || 'None recorded'],
        ['Relationships', view.relationships
          .map((edge) => `${edge.fromId} → ${edge.toId}: trust ${edge.trust}, affection ${edge.affection}, fear ${edge.fear}, obligation ${edge.obligation}, rivalry ${edge.rivalry}`)
          .join('; ') || 'No directed edges'],
        ['Mentor links', view.mentorLinks
          .map((link) => `${link.teacherId} → ${link.learnerId} since month ${link.establishedMonthIndex}`)
          .join('; ') || 'None'],
        ['Completed teaching', view.completedTeachings
          .map((record) => `${record.teacherId} → ${record.learnerId} at month ${record.completedMonthIndex}`)
          .join('; ') || 'None'],
        ['Memories', view.memories
          .map((memory) => `${memory.eventId} (salience ${memory.salience}, month ${memory.recordedMonthIndex})`)
          .join('; ') || 'None'],
        ['Last decision evidence', character.lastDecision ? JSON.stringify(character.lastDecision) : 'No decision yet'],
        ['Recent decisions', JSON.stringify(view.recentDecisions)],
      ];
      for (const [term, value] of fields) {
        const dt = document.createElement('dt'); dt.textContent = term;
        const dd = document.createElement('dd'); dd.textContent = value;
        facts.append(dt, dd);
      }
      const historyHeading = document.createElement('h3');
      historyHeading.textContent = `Objective history (${view.history.length})`;
      const historyList = document.createElement('ol');
      historyList.className = 'events inspector-history';
      historyList.dataset.testid = 'inspector-history';
      if (view.history.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'empty';
        empty.textContent = 'No objective events name this character in the rolling window.';
        historyList.append(empty);
      }
      for (const event of [...view.history].reverse()) {
        const item = document.createElement('li');
        const participants = (event as { participants?: readonly string[] }).participants;
        item.textContent = `#${event.sequence} · month ${event.monthIndex} · ${event.type}${participants?.length ? ` · ${participants.join(', ')}` : ''}`;
        historyList.append(item);
      }
      inspector.append(facts, historyHeading, historyList);
    } else {
      const empty = document.createElement('p'); empty.className = 'empty';
      empty.textContent = 'Select a character to inspect objective debug data.';
      inspector.append(empty);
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
      const calendar = 'year' in event.payload && 'month' in event.payload
        ? `Year ${event.payload.year}, Month ${event.payload.month}`
        : `Month ${event.monthIndex}`;
      const pulse = 'pulse' in event.payload ? ` · pulse ${event.payload.pulse}` : '';
      item.textContent = `#${event.sequence} · ${calendar} · ${event.type}${pulse}`;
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

async function downloadBackup(textPromise: Promise<string | undefined>, worldId: string, suffix: string): Promise<void> {
  const text = await textPromise;
  if (!text) return;
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `shinobi-${worldId}-${suffix}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
