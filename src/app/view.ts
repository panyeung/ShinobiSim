import { formatCalendar } from '../simulation/core/clock';
import { m3CommandSchema, type M3PublicCommand } from '../simulation/core/commands';
import { hashCanonical } from '../simulation/core/hash';
import { compareStableIds } from '../simulation/core/ids';
import type { M3MapProjection } from '../simulation/core/queries';
import { MAX_GOALS_PER_CHARACTER, type M3WorldState } from '../simulation/core/types';
import type { M3CommandResult } from '../simulation/core/engine';
import { derivePoliticsAuthority, isDelegationActive, officeScopedPermissions } from '../simulation/politics/authority';
import type { PoliticsAuthority } from '../simulation/politics/types';
import type { M3EngineQuery, M3EngineQueryResult } from '../workers/m3Protocol';
import type { DiagnosticApp, DiagnosticState, StatusTone } from './diagnosticApp';
import {
  mountMapRenderer,
  type MapRendererHandle,
  type MapRendererOptions,
  type MapSelection,
} from './mapRenderer';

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

/** The M2 diagnostic surface, exported so M3 UI tests can prove it is preserved. */
export const M2_VIEW_TEMPLATE = TEMPLATE;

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

export function mountDiagnosticApp(
  root: HTMLElement,
  app: DiagnosticApp,
  m3?: M3ViewOptions,
): () => void {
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

  // The M3 public view is additive: it renders below the untouched M2
  // diagnostic surface and is only created when the integration supplies its
  // query/action ports.
  let disposeM3: () => void = () => undefined;
  if (m3) {
    const host = document.createElement('div');
    host.dataset.testid = 'm3-view-host';
    root.append(host);
    disposeM3 = mountM3View(host, m3);
  }

  return () => {
    unsubscribe();
    disposeM3();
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

/* ------------------------------------------------------------------------- */
/* M3 read-only public view                                                   */
/* ------------------------------------------------------------------------- */

/** Read-only query boundary. The integrated `M3EngineClient` satisfies it. */
export interface M3QueryPort {
  query(query: M3EngineQuery): Promise<M3EngineQueryResult>;
}

/** Write boundary. Only commands built from frozen schemas cross it. */
export interface M3CommandPort {
  execute(command: M3PublicCommand): Promise<M3CommandResult>;
}

export type M3ContractObjectiveIntent =
  | { readonly kind: 'reach_province'; readonly targetProvinceId: string }
  | {
    readonly kind: 'deliver_resource';
    readonly resourceId: string;
    readonly quantity: number;
    readonly destinationAccountId: string;
  };

export interface M3ContractIntent {
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly actingCharacterId: string;
  readonly issuerAccountId: string;
  readonly objective: M3ContractObjectiveIntent;
  readonly deadlineMonthIndex: number;
  readonly rewardResourceId: string;
  readonly rewardQuantity: number;
}

export interface M3ContractReferenceIntent {
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly actingCharacterId: string;
  readonly contractId: string;
}

export interface M3TransferIntent {
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly actingCharacterId: string;
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: string;
  readonly quantity: number;
}

export interface M3DelegationIntent {
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly actingCharacterId: string;
  readonly officeId: string;
  readonly delegateId: string;
  readonly permissions: readonly string[];
  readonly expiresMonthIndex: number | null;
}

/**
 * Every world write the M3 view can request. The view never mutates state and
 * never calls the engine directly; the integration supplies these actions.
 */
export interface M3ViewActions {
  createContract(intent: M3ContractIntent): Promise<M3CommandResult>;
  acceptContract(intent: M3ContractReferenceIntent): Promise<M3CommandResult>;
  startTravel(intent: M3ContractReferenceIntent): Promise<M3CommandResult>;
  transferResources(intent: M3TransferIntent): Promise<M3CommandResult>;
  setDelegation(intent: M3DelegationIntent): Promise<M3CommandResult>;
}

/**
 * Default action adapter for the integrated worker client. Commands are parsed
 * against the frozen M3 schema before execution, and the command id derives
 * from the intent so an identical retry deduplicates instead of double-applying.
 */
export function createM3ViewActions(port: M3CommandPort): M3ViewActions {
  const submit = (
    actorId: string,
    expectedRevision: number,
    kind: M3PublicCommand['kind'],
    payload: unknown,
  ): Promise<M3CommandResult> => {
    const command = m3CommandSchema.parse({
      commandId: `ui-${kind}-${hashCanonical({ actorId, expectedRevision, kind, payload }).slice('sha256:'.length, 'sha256:'.length + 32)}`,
      actorId,
      expectedRevision,
      kind,
      payload,
    });
    return port.execute(command);
  };

  return {
    createContract: (intent) => submit(intent.actorId, intent.expectedRevision, 'create_contract', {
      actingCharacterId: intent.actingCharacterId,
      issuerAccountId: intent.issuerAccountId,
      objective: intent.objective,
      deadlineMonthIndex: intent.deadlineMonthIndex,
      rewardResourceId: intent.rewardResourceId,
      rewardQuantity: intent.rewardQuantity,
    }),
    acceptContract: (intent) => submit(intent.actorId, intent.expectedRevision, 'accept_contract', {
      actingCharacterId: intent.actingCharacterId,
      contractId: intent.contractId,
    }),
    startTravel: (intent) => submit(intent.actorId, intent.expectedRevision, 'start_travel', {
      actingCharacterId: intent.actingCharacterId,
      contractId: intent.contractId,
    }),
    transferResources: (intent) => submit(intent.actorId, intent.expectedRevision, 'transfer_resources', {
      actingCharacterId: intent.actingCharacterId,
      sourceAccountId: intent.sourceAccountId,
      destinationAccountId: intent.destinationAccountId,
      resourceId: intent.resourceId,
      quantity: intent.quantity,
    }),
    setDelegation: (intent) => submit(intent.actorId, intent.expectedRevision, 'set_delegation', {
      actingCharacterId: intent.actingCharacterId,
      officeId: intent.officeId,
      delegateId: intent.delegateId,
      permissions: [...intent.permissions],
      expiresMonthIndex: intent.expiresMonthIndex,
    }),
  };
}

export type M3MapMount = (
  host: HTMLElement,
  projection: M3MapProjection,
  options: MapRendererOptions,
) => MapRendererHandle | null;

export interface M3ViewStatusNotice {
  readonly tone: StatusTone;
  readonly text: string;
}

export interface M3ViewOptions {
  readonly query: M3QueryPort;
  readonly actions: M3ViewActions;
  /** Injected because this view must never implement engine or worker advance. */
  readonly onAdvance: () => void | Promise<void>;
  /** Test/integration seam; defaults to the integrated Three.js map renderer. */
  readonly mountMap?: M3MapMount;
  /** Receives every status transition, including the pre-apply busy notice. */
  readonly onStatus?: (notice: M3ViewStatusNotice) => void;
}

interface M3Availability {
  readonly enabled: boolean;
  readonly reason: string;
}

type M3Character = M3WorldState['characters'][number];
type M3Contract = M3WorldState['contracts'][number];
type M3Account = M3WorldState['economy']['accounts'][number];
type M3SettlementAccount = Extract<M3Account, { kind: 'settlement' }>;

interface M3SelectEntry {
  readonly value: string;
  readonly label: string;
}

function controlledCharacter(world: M3WorldState): M3Character | null {
  const id = world.politics.controlledCharacterId;
  if (id === null) return null;
  const character = world.characters.find((candidate) => candidate.characterId === id);
  return character?.status === 'living' ? character : null;
}

function authorityFor(world: M3WorldState, characterId: M3Character['characterId']): PoliticsAuthority {
  return derivePoliticsAuthority({
    politics: world.politics,
    characters: world.characters,
    characterId,
    monthIndex: world.clock.monthIndex,
  });
}

function settlementAccounts(world: M3WorldState): M3SettlementAccount[] {
  return world.economy.accounts
    .filter((account): account is M3SettlementAccount => account.kind === 'settlement')
    .sort((left, right) => compareStableIds(left.accountId, right.accountId));
}

function accountsWithPermission(world: M3WorldState, prefix: string): M3SettlementAccount[] {
  const controlledId = world.politics.controlledCharacterId;
  if (!controlledId) return [];
  const authority = authorityFor(world, controlledId);
  return settlementAccounts(world).filter((account) =>
    authority.permissions.includes(`${prefix}${account.settlementId}`));
}

function baseAvailability(world: M3WorldState | null): M3Availability {
  if (!world) return { enabled: false, reason: 'Load an M3 world before issuing commands.' };
  const id = world.politics.controlledCharacterId;
  if (id === null) {
    return { enabled: false, reason: 'M2 imports start in observer mode; public commands need a living controlled character.' };
  }
  const character = world.characters.find((candidate) => candidate.characterId === id);
  if (!character || character.status !== 'living') {
    return { enabled: false, reason: 'The controlled character is missing or deceased; no public command can act.' };
  }
  return { enabled: true, reason: '' };
}

function issuerAvailability(world: M3WorldState | null, accountId: string): M3Availability {
  const base = baseAvailability(world);
  if (!base.enabled || !world) return base;
  if (accountsWithPermission(world, 'contract.issue:').length === 0) {
    return { enabled: false, reason: 'The controlled character holds no contract.issue authority for any settlement.' };
  }
  const account = world.economy.accounts.find((candidate) => candidate.accountId === accountId);
  if (!account || account.kind !== 'settlement') {
    return { enabled: false, reason: 'Choose a settlement account with contract-issuing authority.' };
  }
  const permission = `contract.issue:${account.settlementId}`;
  if (!authorityFor(world, world.politics.controlledCharacterId!).permissions.includes(permission)) {
    return { enabled: false, reason: `The controlled character lacks ${permission}.` };
  }
  return { enabled: true, reason: '' };
}

function spendAvailability(world: M3WorldState | null, accountId: string): M3Availability {
  const base = baseAvailability(world);
  if (!base.enabled || !world) return base;
  if (accountsWithPermission(world, 'account.spend:').length === 0) {
    return { enabled: false, reason: 'The controlled character holds no account.spend authority for any settlement.' };
  }
  const account = world.economy.accounts.find((candidate) => candidate.accountId === accountId);
  if (!account || account.kind !== 'settlement') {
    return { enabled: false, reason: 'Choose a settlement account the controlled character may debit.' };
  }
  const permission = `account.spend:${account.settlementId}`;
  if (!authorityFor(world, world.politics.controlledCharacterId!).permissions.includes(permission)) {
    return { enabled: false, reason: `The controlled character lacks ${permission}.` };
  }
  return { enabled: true, reason: '' };
}

function delegationAvailability(world: M3WorldState | null, officeId: string): M3Availability {
  const base = baseAvailability(world);
  if (!base.enabled || !world) return base;
  const controlledId = world.politics.controlledCharacterId;
  const held = world.politics.offices.filter((office) => office.holderId === controlledId);
  if (held.length === 0) {
    return { enabled: false, reason: 'The controlled character holds no authority office to delegate.' };
  }
  if (!held.some((office) => office.officeId === officeId)) {
    return { enabled: false, reason: 'Delegations can only name an office the controlled character holds.' };
  }
  return { enabled: true, reason: '' };
}

function rewardAccountAvailable(world: M3WorldState, contract: M3Contract, characterId: M3Character['characterId']): M3SettlementAccount | null {
  const authority = authorityFor(world, characterId);
  return settlementAccounts(world).find((account) =>
    account.resourceId === contract.rewardResourceId
    && authority.permissions.includes(`account.spend:${account.settlementId}`)) ?? null;
}

function acceptAvailability(world: M3WorldState | null, contract: M3Contract): M3Availability {
  const base = baseAvailability(world);
  if (!base.enabled || !world) return base;
  if (contract.status !== 'open') return { enabled: false, reason: 'This contract is already accepted.' };
  const controlled = controlledCharacter(world);
  if (!controlled) return { enabled: false, reason: base.reason };
  if (contract.issuerCharacterId === controlled.characterId) {
    return { enabled: false, reason: 'The issuing character cannot accept its own contract.' };
  }
  if (contract.objective.kind === 'reach_province' && controlled.goalIds.length >= MAX_GOALS_PER_CHARACTER) {
    return { enabled: false, reason: 'The controlled character has no free travel-goal slot.' };
  }
  if (!rewardAccountAvailable(world, contract, controlled.characterId)) {
    return { enabled: false, reason: `The controlled character holds no account.spend authority for a settlement ${contract.rewardResourceId} account.` };
  }
  return { enabled: true, reason: '' };
}

/**
 * Travel is only offered for an accepted, bound reach-province contract whose
 * recipient is the controlled character. An open contract can be accepted but
 * never started, so the no-travel-without-bound-contract rule stays visible.
 */
function travelAvailability(world: M3WorldState | null, contract: M3Contract): M3Availability {
  const base = baseAvailability(world);
  if (!base.enabled || !world) return base;
  if (contract.objective.kind !== 'reach_province') {
    return { enabled: false, reason: 'Travel applies only to reach-province contracts.' };
  }
  if (contract.status !== 'accepted') {
    return { enabled: false, reason: 'Travel requires an accepted, bound contract. Accept this contract first.' };
  }
  const controlled = controlledCharacter(world);
  if (!controlled) return { enabled: false, reason: base.reason };
  if (contract.recipientCharacterId !== controlled.characterId) {
    return { enabled: false, reason: 'Only the contract recipient can start this travel.' };
  }
  if (controlled.activeActivityId !== null) {
    return { enabled: false, reason: 'The controlled character is already busy and cannot start travel.' };
  }
  const boundGoal = world.goals.find((goal) => 'contractId' in goal
    && goal.contractId === contract.contractId
    && goal.kind === 'reach_province'
    && goal.status === 'open');
  if (!boundGoal) {
    return { enabled: false, reason: 'The accepted contract has no open bound travel goal.' };
  }
  if (world.clock.monthIndex > contract.deadlineMonthIndex) {
    return { enabled: false, reason: 'The contract deadline has passed.' };
  }
  return { enabled: true, reason: '' };
}

function objectiveLabel(contract: M3Contract): string {
  return contract.objective.kind === 'reach_province'
    ? `reach ${contract.objective.targetProvinceId}`
    : `deliver ${contract.objective.quantity} ${contract.objective.resourceId} to ${contract.objective.destinationAccountId}`;
}

function m3Element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  testId?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (testId) node.dataset.testid = testId;
  if (className) node.className = className;
  return node;
}

function m3Field(doc: Document, caption: string, control: HTMLElement): HTMLLabelElement {
  const label = doc.createElement('label');
  label.className = 'm3-field';
  const text = doc.createElement('span');
  text.textContent = caption;
  label.append(text, control);
  return label;
}

function m3Span(doc: Document, text: string, testId?: string): HTMLSpanElement {
  const span = doc.createElement('span');
  span.textContent = text;
  if (testId) span.dataset.testid = testId;
  return span;
}

function setSelectOptions(
  select: HTMLSelectElement,
  entries: readonly M3SelectEntry[],
  preferred = select.value,
): void {
  select.replaceChildren(...entries.map(({ value, label }) => {
    const option = select.ownerDocument.createElement('option');
    option.value = value;
    option.textContent = label;
    return option;
  }));
  if (entries.some((entry) => entry.value === preferred)) select.value = preferred;
  else select.value = entries[0]?.value ?? '';
}

function applyAvailability(
  button: HTMLButtonElement,
  reasonNode: HTMLElement,
  availability: M3Availability,
  busy: boolean,
): void {
  button.disabled = busy || !availability.enabled;
  const reason = busy ? 'Another command is in progress.' : availability.reason;
  setReason(reasonNode, reason);
  if (reason.length > 0) button.setAttribute('aria-describedby', reasonNode.id);
  else button.removeAttribute('aria-describedby');
}

/**
 * Mounts the M3 public view. It renders immutable `M3WorldState` and
 * `M3MapProjection` snapshots, routes every write through injected async
 * actions, and reports a success tone only after an `applied` command result.
 */
export function mountM3View(root: HTMLElement, options: M3ViewOptions): () => void {
  const doc = root.ownerDocument;
  if (!doc) throw new Error('M3 view requires a document');
  const view = m3Element(doc, 'section', 'm3-view', 'm3-view');
  view.setAttribute('aria-labelledby', 'm3-heading');
  root.append(view);

  const header = m3Element(doc, 'header', undefined, 'm3-header');
  const heading = doc.createElement('h2');
  heading.id = 'm3-heading';
  heading.textContent = 'M3 world';
  const subtitle = m3Element(doc, 'p', 'm3-subtitle', 'subtitle');
  subtitle.textContent = 'Read-only public view. Every write is an injected action that runs through the engine client; success appears only after an applied, durable command.';
  const headerButtons = m3Element(doc, 'div', undefined, 'buttons');
  const refreshButton = m3Element(doc, 'button', 'm3-refresh');
  refreshButton.type = 'button';
  refreshButton.textContent = 'Refresh world';
  const advanceButton = m3Element(doc, 'button', 'm3-advance');
  advanceButton.type = 'button';
  advanceButton.textContent = 'Advance one month';
  headerButtons.append(refreshButton, advanceButton);
  const advanceHint = m3Element(doc, 'p', 'm3-advance-reason', 'field-hint');
  advanceHint.textContent = 'Advance is injected by the integration layer; this view never advances the engine itself.';
  const status = m3Element(doc, 'p', 'm3-status', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  header.append(heading, subtitle, headerButtons, advanceHint, status);

  const summarySection = m3Element(doc, 'section', undefined, 'card');
  const summaryHeading = doc.createElement('h3');
  summaryHeading.textContent = 'World summary';
  const summaryFacts = doc.createElement('dl');
  summaryFacts.className = 'facts';
  const summaryFields: Array<[string, HTMLElement]> = [
    ['World', m3Span(doc, 'Not loaded', 'm3-summary-world')],
    ['Seed', m3Span(doc, 'Not loaded', 'm3-summary-seed')],
    ['Revision', m3Span(doc, '0', 'm3-summary-revision')],
    ['Calendar', m3Span(doc, 'Year 1, Month 1', 'm3-summary-calendar')],
    ['Month index', m3Span(doc, '0', 'm3-summary-month')],
    ['Ticks', m3Span(doc, '0', 'm3-summary-ticks')],
    ['Controlled character', m3Span(doc, 'None', 'm3-summary-controlled')],
    ['Engine', m3Span(doc, 'Not loaded', 'm3-summary-engine')],
  ];
  const summaryValues = new Map<string, HTMLElement>();
  for (const [term, value] of summaryFields) {
    const dt = doc.createElement('dt');
    dt.textContent = term;
    const dd = doc.createElement('dd');
    dd.append(value);
    summaryValues.set(term, value);
    summaryFacts.append(dt, dd);
  }
  summarySection.append(summaryHeading, summaryFacts);

  const mapSection = m3Element(doc, 'section', undefined, 'card');
  const mapHeading = doc.createElement('h3');
  mapHeading.textContent = 'Map';
  const mapHost = m3Element(doc, 'div', 'm3-map', 'm3-map-host');
  const mapNote = m3Element(doc, 'p', 'm3-map-note', 'field-hint');
  const mapFallback = m3Element(doc, 'div', 'm3-map-fallback', 'm3-map-fallback');
  mapFallback.setAttribute('role', 'listbox');
  mapFallback.setAttribute('aria-label', 'Map provinces, settlements and characters');
  const selectionPanel = m3Element(doc, 'div', 'm3-map-selection', 'm3-map-selection');
  selectionPanel.setAttribute('aria-live', 'polite');
  mapSection.append(mapHeading, mapHost, mapNote, mapFallback, selectionPanel);

  const rosterSection = m3Element(doc, 'section', undefined, 'card');
  const rosterHeading = doc.createElement('h3');
  rosterHeading.textContent = 'Roster and office authority';
  const authorityLine = m3Element(doc, 'p', 'm3-authority', 'm3-authority');
  const rosterList = m3Element(doc, 'ul', 'm3-roster', 'm3-list');
  const officeList = m3Element(doc, 'ul', 'm3-offices', 'm3-list');
  const delegationList = m3Element(doc, 'ul', 'm3-delegations', 'm3-list');
  rosterSection.append(rosterHeading, authorityLine, rosterList, officeList, delegationList);

  const accountsSection = m3Element(doc, 'section', undefined, 'card');
  const accountsHeading = doc.createElement('h3');
  accountsHeading.textContent = 'Settlement accounts and balances';
  const accountsList = m3Element(doc, 'div', 'm3-accounts', 'm3-accounts');
  accountsSection.append(accountsHeading, accountsList);

  const contractsSection = m3Element(doc, 'section', undefined, 'card');
  const contractsHeading = doc.createElement('h3');
  contractsHeading.textContent = 'Active contracts';
  const contractsList = m3Element(doc, 'ul', 'm3-contracts', 'm3-list');
  contractsSection.append(contractsHeading, contractsList);

  const commandsSection = m3Element(doc, 'section', undefined, 'card');
  const commandsHeading = doc.createElement('h3');
  commandsHeading.textContent = 'Public commands';
  const commandsHint = m3Element(doc, 'p', undefined, 'field-hint');
  commandsHint.textContent = 'Only the living controlled character can act. Office or delegated authority is required for each settlement-scoped permission, and the engine rechecks it.';

  const contractForm = doc.createElement('form');
  contractForm.dataset.testid = 'm3-contract-controls';
  const contractFieldset = doc.createElement('fieldset');
  contractFieldset.className = 'scenario-form';
  const contractLegend = doc.createElement('legend');
  contractLegend.textContent = 'Create contract';
  const contractIssuer = doc.createElement('select');
  contractIssuer.dataset.testid = 'm3-contract-issuer';
  const contractObjective = doc.createElement('select');
  contractObjective.dataset.testid = 'm3-contract-objective';
  for (const [value, label] of [['reach_province', 'Reach a province'], ['deliver_resource', 'Deliver resources']]) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = label;
    contractObjective.append(option);
  }
  const contractTarget = doc.createElement('select');
  contractTarget.dataset.testid = 'm3-contract-target';
  const contractDelivery = doc.createElement('div');
  contractDelivery.dataset.testid = 'm3-contract-delivery';
  const contractResource = doc.createElement('select');
  contractResource.dataset.testid = 'm3-contract-resource';
  const contractQuantity = doc.createElement('input');
  contractQuantity.type = 'number';
  contractQuantity.min = '1';
  contractQuantity.step = '1';
  contractQuantity.value = '1';
  contractQuantity.dataset.testid = 'm3-contract-quantity';
  const contractDestination = doc.createElement('select');
  contractDestination.dataset.testid = 'm3-contract-destination';
  contractDelivery.append(
    m3Field(doc, 'Delivery resource', contractResource),
    m3Field(doc, 'Delivery quantity', contractQuantity),
    m3Field(doc, 'Destination account', contractDestination),
  );
  const contractDeadline = doc.createElement('input');
  contractDeadline.type = 'number';
  contractDeadline.min = '0';
  contractDeadline.step = '1';
  contractDeadline.dataset.testid = 'm3-contract-deadline';
  const contractRewardResource = m3Span(doc, 'No issuer account', 'm3-contract-reward-resource');
  const contractRewardRow = doc.createElement('p');
  contractRewardRow.className = 'field-hint';
  contractRewardRow.append(doc.createTextNode('Reward resource: '), contractRewardResource);
  const contractRewardQuantity = doc.createElement('input');
  contractRewardQuantity.type = 'number';
  contractRewardQuantity.min = '1';
  contractRewardQuantity.step = '1';
  contractRewardQuantity.value = '1';
  contractRewardQuantity.dataset.testid = 'm3-contract-reward-quantity';
  const contractSubmit = m3Element(doc, 'button', 'm3-contract-submit');
  contractSubmit.type = 'submit';
  contractSubmit.textContent = 'Create contract';
  const contractReason = m3Element(doc, 'p', 'm3-contract-reason', 'action-reason');
  contractReason.id = 'm3-contract-reason';
  const contractButtons = doc.createElement('div');
  contractButtons.className = 'buttons';
  contractButtons.append(contractSubmit);
  contractFieldset.append(
    contractLegend,
    m3Field(doc, 'Issuer account', contractIssuer),
    m3Field(doc, 'Objective', contractObjective),
    m3Field(doc, 'Target province', contractTarget),
    contractDelivery,
    m3Field(doc, 'Deadline month', contractDeadline),
    contractRewardRow,
    m3Field(doc, 'Reward quantity', contractRewardQuantity),
    contractButtons,
    contractReason,
  );
  contractForm.append(contractFieldset);

  const transferForm = doc.createElement('form');
  transferForm.dataset.testid = 'm3-transfer-controls';
  const transferFieldset = doc.createElement('fieldset');
  transferFieldset.className = 'scenario-form';
  const transferLegend = doc.createElement('legend');
  transferLegend.textContent = 'Transfer resources';
  const transferSource = doc.createElement('select');
  transferSource.dataset.testid = 'm3-transfer-source';
  const transferDestination = doc.createElement('select');
  transferDestination.dataset.testid = 'm3-transfer-destination';
  const transferResourceLine = m3Element(doc, 'p', 'm3-transfer-resource', 'field-hint');
  const transferQuantity = doc.createElement('input');
  transferQuantity.type = 'number';
  transferQuantity.min = '1';
  transferQuantity.step = '1';
  transferQuantity.value = '1';
  transferQuantity.dataset.testid = 'm3-transfer-quantity';
  const transferSubmit = m3Element(doc, 'button', 'm3-transfer-submit');
  transferSubmit.type = 'submit';
  transferSubmit.textContent = 'Transfer';
  const transferReason = m3Element(doc, 'p', 'm3-transfer-reason', 'action-reason');
  transferReason.id = 'm3-transfer-reason';
  const transferButtons = doc.createElement('div');
  transferButtons.className = 'buttons';
  transferButtons.append(transferSubmit);
  transferFieldset.append(
    transferLegend,
    m3Field(doc, 'Source account', transferSource),
    transferResourceLine,
    m3Field(doc, 'Destination account', transferDestination),
    m3Field(doc, 'Quantity', transferQuantity),
    transferButtons,
    transferReason,
  );
  transferForm.append(transferFieldset);

  const delegationForm = doc.createElement('form');
  delegationForm.dataset.testid = 'm3-delegation-controls';
  const delegationFieldset = doc.createElement('fieldset');
  delegationFieldset.className = 'scenario-form';
  const delegationLegend = doc.createElement('legend');
  delegationLegend.textContent = 'Delegate office authority';
  const delegationOffice = doc.createElement('select');
  delegationOffice.dataset.testid = 'm3-delegation-office';
  const delegationDelegate = doc.createElement('select');
  delegationDelegate.dataset.testid = 'm3-delegation-delegate';
  const delegationPermissionRow = doc.createElement('div');
  delegationPermissionRow.dataset.testid = 'm3-delegation-permissions';
  delegationPermissionRow.className = 'm3-permissions';
  const delegationPermissionInputs = [0, 1].map((index) => {
    const input = doc.createElement('input');
    input.type = 'checkbox';
    input.dataset.testid = `m3-delegation-permission-${index}`;
    return input;
  });
  const delegationPermissionLabels = [0, 1].map((index) => {
    const label = doc.createElement('label');
    label.className = 'm3-check';
    label.append(delegationPermissionInputs[index]!, m3Span(doc, ''));
    return label;
  });
  delegationPermissionRow.append(...delegationPermissionLabels);
  const delegationExpiry = doc.createElement('input');
  delegationExpiry.type = 'number';
  delegationExpiry.min = '0';
  delegationExpiry.step = '1';
  delegationExpiry.dataset.testid = 'm3-delegation-expiry';
  const delegationSubmit = m3Element(doc, 'button', 'm3-delegation-submit');
  delegationSubmit.type = 'submit';
  delegationSubmit.textContent = 'Set delegation';
  const delegationReason = m3Element(doc, 'p', 'm3-delegation-reason', 'action-reason');
  delegationReason.id = 'm3-delegation-reason';
  const delegationButtons = doc.createElement('div');
  delegationButtons.className = 'buttons';
  delegationButtons.append(delegationSubmit);
  delegationFieldset.append(
    delegationLegend,
    m3Field(doc, 'Office', delegationOffice),
    m3Field(doc, 'Delegate', delegationDelegate),
    delegationPermissionRow,
    m3Field(doc, 'Expiry month (blank for never)', delegationExpiry),
    delegationButtons,
    delegationReason,
  );
  delegationForm.append(delegationFieldset);

  commandsSection.append(commandsHeading, commandsHint, contractForm, transferForm, delegationForm);
  view.append(header, summarySection, mapSection, rosterSection, accountsSection, contractsSection, commandsSection);

  const state: {
    world: M3WorldState | null;
    map: M3MapProjection | null;
    selection: MapSelection | null;
    busy: boolean;
    status: M3ViewStatusNotice;
  } = {
    world: null,
    map: null,
    selection: null,
    busy: false,
    status: { tone: 'idle', text: 'Loading the M3 world…' },
  };
  let mapHandle: MapRendererHandle | null = null;
  let disposed = false;

  const setStatus = (tone: StatusTone, text: string): void => {
    state.status = { tone, text };
    status.textContent = text;
    status.dataset.tone = tone;
    options.onStatus?.({ tone, text });
  };

  const disposeMapHandle = (): void => {
    if (!mapHandle) return;
    try {
      mapHandle.dispose();
    } catch {
      // Disposal must not break unmounting or a failed refresh.
    }
    mapHandle = null;
  };

  const updateMapHandle = (): void => {
    if (disposed) return;
    if (!state.map) {
      disposeMapHandle();
      mapNote.textContent = 'No map projection is loaded.';
      return;
    }
    if (!mapHandle) {
      try {
        mapHandle = (options.mountMap ?? mountMapRenderer)(mapHost, state.map, {
          onSelect: (selection) => selectEntity(selection),
          onUnavailable: () => {
            mapNote.textContent = '3D map unavailable in this browser; use the accessible map list.';
          },
        });
      } catch (error) {
        mapHandle = null;
        mapNote.textContent = `3D map failed to mount: ${error instanceof Error ? error.message : String(error)}. Use the accessible map list.`;
      }
      if (!mapHandle && mapNote.textContent.length === 0) {
        mapNote.textContent = '3D map unavailable; use the accessible map list.';
      }
      return;
    }
    try {
      mapHandle.update(state.map);
    } catch (error) {
      disposeMapHandle();
      mapNote.textContent = `3D map update failed: ${error instanceof Error ? error.message : String(error)}. Use the accessible map list.`;
    }
  };

  const entityMatches = (button: HTMLElement, selection: MapSelection): boolean =>
    button.dataset.kind === selection.kind && button.dataset.entityId === selection.entityId;

  const renderSelection = (): void => {
    selectionPanel.replaceChildren();
    const map = state.map;
    const selection = state.selection;
    if (!map || !selection) {
      selectionPanel.append(m3Span(doc, 'Nothing selected. Choose a map entry to inspect its province, settlement or character.'));
      return;
    }
    const facts = doc.createElement('dl');
    facts.className = 'facts';
    const add = (term: string, value: string): void => {
      const dt = doc.createElement('dt');
      dt.textContent = term;
      const dd = doc.createElement('dd');
      dd.textContent = value;
      facts.append(dt, dd);
    };
    if (selection.kind === 'province') {
      const province = map.provinces.find((item) => item.provinceId === selection.entityId);
      if (!province) { state.selection = null; renderSelection(); return; }
      add('Province', province.provinceId);
      add('Display key', province.displayKey);
      add('Controlled by clan', province.controlledByClanId ?? 'No controlling clan');
      add('Settlements', map.settlements.filter((item) => item.provinceId === province.provinceId)
        .map((item) => item.settlementId).join(', ') || 'None');
      add('Characters', map.characters.filter((item) => item.provinceId === province.provinceId)
        .map((item) => `${item.characterId} (${item.status})`).join(', ') || 'None');
      add('Routes', map.routes.filter((route) =>
        route.fromProvinceId === province.provinceId || route.toProvinceId === province.provinceId)
        .map((route) => `${route.edgeId}: ${route.fromProvinceId} → ${route.toProvinceId} (${route.durationMonths} months)`)
        .join('; ') || 'None');
    } else if (selection.kind === 'settlement') {
      const settlement = map.settlements.find((item) => item.settlementId === selection.entityId);
      if (!settlement) { state.selection = null; renderSelection(); return; }
      add('Settlement', settlement.settlementId);
      add('Province', settlement.provinceId);
      add('Population', String(settlement.population));
      add('Authority office', settlement.authorityOfficeId);
      add('Holder', settlement.officeHolderCharacterId ?? 'Vacant');
      add('Stocks', settlement.stocks.map((stock) => `${stock.resourceId}: ${stock.balance}`).join('; ') || 'No stock records');
    } else {
      const character = map.characters.find((item) => item.characterId === selection.entityId);
      if (!character) { state.selection = null; renderSelection(); return; }
      add('Character', character.characterId);
      add('Display name key', character.displayNameKey);
      add('Province', character.provinceId);
      add('Status', character.status);
      add('Controlled', character.controlled ? 'Yes' : 'No');
      add('Clan', character.clanId ?? 'None');
    }
    selectionPanel.append(facts);
  };

  const renderMapFallback = (): void => {
    mapFallback.replaceChildren();
    const map = state.map;
    if (!map) {
      mapFallback.append(m3Span(doc, 'No M3 map projection is loaded.'));
      renderSelection();
      return;
    }
    const entries: Array<{ kind: MapSelection['kind']; id: string; label: string }> = [
      ...map.provinces.map((province) => ({
        kind: 'province' as const,
        id: province.provinceId,
        label: `Province ${province.displayKey} · ${province.provinceId}${province.controlledByClanId ? ` · ${province.controlledByClanId}` : ''}`,
      })),
      ...map.settlements.map((settlement) => ({
        kind: 'settlement' as const,
        id: settlement.settlementId,
        label: `Settlement ${settlement.settlementId} · population ${settlement.population} · ${settlement.officeHolderCharacterId ?? 'vacant office'}`,
      })),
      ...map.characters.map((character) => ({
        kind: 'character' as const,
        id: character.characterId,
        label: `Character ${character.characterId} · ${character.status}${character.controlled ? ' · controlled' : ''} · ${character.provinceId}`,
      })),
    ];
    for (const entry of entries) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.dataset.testid = `m3-map-${entry.kind}-${entry.id}`;
      button.dataset.kind = entry.kind;
      button.dataset.entityId = entry.id;
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(state.selection !== null && entityMatches(button, state.selection)));
      button.textContent = entry.label;
      button.addEventListener('click', () => selectEntity({ kind: entry.kind, entityId: entry.id }));
      mapFallback.append(button);
    }
    renderSelection();
  };

  const selectEntity = (selection: MapSelection | null): void => {
    state.selection = selection;
    for (const child of Array.from(mapFallback.children)) {
      const button = child as HTMLElement;
      button.setAttribute('aria-selected', String(selection !== null && entityMatches(button, selection)));
    }
    renderSelection();
  };

  const renderSummary = (): void => {
    const world = state.world;
    const controlledId = world?.politics.controlledCharacterId ?? null;
    summaryValues.get('World')!.textContent = world?.worldId ?? 'Not loaded';
    summaryValues.get('Seed')!.textContent = world?.seed ?? 'Not loaded';
    summaryValues.get('Revision')!.textContent = String(world?.revision ?? 0);
    summaryValues.get('Calendar')!.textContent = world ? formatCalendar(world.clock.monthIndex) : 'Year 1, Month 1';
    summaryValues.get('Month index')!.textContent = String(world?.clock.monthIndex ?? 0);
    summaryValues.get('Ticks')!.textContent = String(world?.tickCount ?? 0);
    summaryValues.get('Controlled character')!.textContent = controlledId ?? 'None (observer)';
    summaryValues.get('Engine')!.textContent = world ? `${world.engineVersion} · schema ${world.schemaVersion}` : 'Not loaded';
  };

  const renderRoster = (): void => {
    rosterList.replaceChildren();
    officeList.replaceChildren();
    delegationList.replaceChildren();
    const world = state.world;
    if (!world) {
      authorityLine.textContent = 'No M3 world is loaded.';
      rosterList.append(m3Span(doc, 'No roster is loaded.'));
      officeList.append(m3Span(doc, 'No office records are loaded.'));
      delegationList.append(m3Span(doc, 'No delegation records are loaded.'));
      return;
    }
    const controlled = controlledCharacter(world);
    const authority = controlled ? authorityFor(world, controlled.characterId) : null;
    authorityLine.textContent = controlled
      ? `${controlled.characterId} · offices: ${authority?.officeIds.join(', ') || 'none'} · delegations: ${authority?.delegationIds.join(', ') || 'none'} · permissions: ${authority?.permissions.join(', ') || 'none'}`
      : 'No living controlled character; public commands stay disabled.';
    const clanByCharacter = new Map(world.politics.clanMemberships
      .filter((membership) => membership.status === 'active')
      .map((membership) => [membership.characterId, membership.clanId]));
    for (const character of [...world.characters].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
      const item = doc.createElement('li');
      item.dataset.testid = `m3-roster-${character.characterId}`;
      item.textContent = `${character.characterId} · ${character.status} · ${character.locationId} · clan ${clanByCharacter.get(character.characterId) ?? 'none'} · ${character.goalIds.length} goals${character.characterId === world.politics.controlledCharacterId ? ' · CONTROLLED' : ''}`;
      rosterList.append(item);
    }
    const offices = [...world.politics.offices].sort((left, right) => compareStableIds(left.officeId, right.officeId));
    for (const office of offices) {
      const item = doc.createElement('li');
      item.dataset.testid = `m3-office-${office.officeId}`;
      item.textContent = `${office.officeId} · ${office.settlementId} · ${office.holderId ? `holder ${office.holderId}` : 'VACANT; no authority'} · permissions ${officeScopedPermissions(office).join(', ')}`;
      officeList.append(item);
    }
    const delegations = [...world.politics.delegations].sort((left, right) => compareStableIds(left.delegationId, right.delegationId));
    if (delegations.length === 0) {
      delegationList.append(m3Span(doc, 'No delegations.'));
    } else {
      for (const delegation of delegations) {
        const item = doc.createElement('li');
        item.dataset.testid = `m3-delegation-${delegation.delegationId}`;
        item.textContent = `${delegation.delegationId} · ${delegation.officeId} · ${delegation.grantorId} → ${delegation.delegateId} · ${delegation.permissions.join(', ')} · expires ${delegation.expiresMonthIndex === null ? 'never' : formatCalendar(delegation.expiresMonthIndex)}${isDelegationActive(delegation, world.clock.monthIndex) ? '' : ' · EXPIRED'}`;
        delegationList.append(item);
      }
    }
  };

  const renderAccounts = (): void => {
    accountsList.replaceChildren();
    const world = state.world;
    if (!world) {
      accountsList.append(m3Span(doc, 'No account records are loaded.'));
      return;
    }
    const accountsBySettlement = new Map<string, M3Account[]>();
    for (const account of settlementAccounts(world)) {
      if (account.kind !== 'settlement') continue;
      const list = accountsBySettlement.get(account.settlementId) ?? [];
      list.push(account);
      accountsBySettlement.set(account.settlementId, list);
    }
    for (const settlement of [...world.economy.settlements].sort((left, right) => compareStableIds(left.settlementId, right.settlementId))) {
      const block = doc.createElement('div');
      block.className = 'm3-account-block';
      const heading = doc.createElement('h4');
      heading.textContent = `${settlement.settlementId} · ${settlement.provinceId} · population ${settlement.population}`;
      const list = doc.createElement('ul');
      list.className = 'm3-list';
      for (const account of accountsBySettlement.get(settlement.settlementId) ?? []) {
        const item = doc.createElement('li');
        item.dataset.testid = `m3-account-${account.accountId}`;
        item.textContent = `${account.accountId} · ${account.resourceId} · balance ${account.balance}`;
        list.append(item);
      }
      block.append(heading, list);
      accountsList.append(block);
    }
    const escrow = world.economy.accounts
      .filter((account) => account.kind === 'escrow')
      .sort((left, right) => compareStableIds(left.accountId, right.accountId));
    if (escrow.length > 0) {
      const heading = doc.createElement('h4');
      heading.textContent = 'Escrow accounts';
      const list = doc.createElement('ul');
      list.className = 'm3-list';
      for (const account of escrow) {
        if (account.kind !== 'escrow') continue;
        const item = doc.createElement('li');
        item.dataset.testid = `m3-account-${account.accountId}`;
        item.textContent = `${account.accountId} · contract ${account.contractId} · ${account.resourceId} · balance ${account.balance}`;
        list.append(item);
      }
      accountsList.append(heading, list);
    }
  };

  const renderContracts = (): void => {
    contractsList.replaceChildren();
    const world = state.world;
    if (!world) {
      contractsList.append(m3Span(doc, 'No contract records are loaded.'));
      return;
    }
    if (world.contracts.length === 0) {
      contractsList.append(m3Span(doc, 'No active contracts.'));
      return;
    }
    for (const contract of [...world.contracts].sort((left, right) => compareStableIds(left.contractId, right.contractId))) {
      const item = doc.createElement('li');
      item.dataset.testid = `m3-contract-${contract.contractId}`;
      const summary = doc.createElement('p');
      summary.className = 'm3-contract-summary';
      summary.textContent = `${contract.contractId} · ${contract.status} · ${objectiveLabel(contract)} · reward ${contract.rewardQuantity} ${contract.rewardResourceId} · deadline ${formatCalendar(contract.deadlineMonthIndex)} · issuer ${contract.issuerCharacterId} · ${contract.recipientCharacterId ? `recipient ${contract.recipientCharacterId}` : 'open to any recipient'} · delivered ${contract.deliveredQuantity}`;
      const controls = doc.createElement('div');
      controls.className = 'buttons';
      const accept = doc.createElement('button');
      accept.type = 'button';
      accept.dataset.testid = `m3-accept-${contract.contractId}`;
      accept.textContent = 'Accept contract';
      const acceptState = acceptAvailability(world, contract);
      const acceptReason = m3Element(doc, 'p', `m3-accept-reason-${contract.contractId}`, 'action-reason');
      acceptReason.id = `m3-accept-reason-${contract.contractId}`;
      applyAvailability(accept, acceptReason, acceptState, state.busy);
      accept.addEventListener('click', () => void acceptContract(contract.contractId));
      const travel = doc.createElement('button');
      travel.type = 'button';
      travel.dataset.testid = `m3-travel-${contract.contractId}`;
      travel.textContent = 'Start travel';
      const travelState = travelAvailability(world, contract);
      const travelReason = m3Element(doc, 'p', `m3-travel-reason-${contract.contractId}`, 'action-reason');
      travelReason.id = `m3-travel-reason-${contract.contractId}`;
      applyAvailability(travel, travelReason, travelState, state.busy);
      travel.addEventListener('click', () => void startTravel(contract.contractId));
      controls.append(accept, travel);
      item.append(summary, controls, acceptReason, travelReason);
      contractsList.append(item);
    }
  };

  const syncSummaryAndLists = (): void => {
    renderSummary();
    renderMapFallback();
    renderRoster();
    renderAccounts();
    renderContracts();
  };

  const syncCommandForms = (): void => {
    const world = state.world;
    const formLocked = state.busy || !world;
    const issuerAccounts = world ? accountsWithPermission(world, 'contract.issue:') : [];
    setSelectOptions(contractIssuer, issuerAccounts.map((account) => ({
      value: account.accountId,
      label: account.kind === 'settlement' ? `${account.settlementId} · ${account.resourceId} · balance ${account.balance}` : account.accountId,
    })));
    const issuer = issuerAccounts.find((account) => account.accountId === contractIssuer.value) ?? null;
    contractRewardResource.textContent = issuer?.resourceId ?? 'No issuer account';
    if (world) {
      setSelectOptions(contractTarget, [...state.map?.provinces ?? []]
        .sort((left, right) => compareStableIds(left.provinceId, right.provinceId))
        .map((province) => ({ value: province.provinceId, label: `${province.displayKey} · ${province.provinceId}` })));
      const resources = [...new Set(settlementAccounts(world)
        .flatMap((account) => account.kind === 'settlement' ? [account.resourceId] : []))].sort(compareStableIds);
      setSelectOptions(contractResource, resources.map((resourceId) => ({ value: resourceId, label: resourceId })));
      const destinationAccounts = settlementAccounts(world).filter((account) =>
        account.kind === 'settlement'
        && account.resourceId === contractResource.value
        && account.accountId !== contractIssuer.value);
      setSelectOptions(contractDestination, destinationAccounts.map((account) => ({
        value: account.accountId,
        label: `${account.settlementId} · ${account.resourceId} · balance ${account.balance}`,
      })));
      const minDeadline = world.clock.monthIndex;
      contractDeadline.min = String(minDeadline);
      const deadlineText = contractDeadline.value.trim();
      const deadline = Number(deadlineText);
      if (deadlineText.length === 0 || !Number.isInteger(deadline) || deadline < minDeadline) {
        contractDeadline.value = String(minDeadline + 12);
      }
    } else {
      setSelectOptions(contractTarget, []);
      setSelectOptions(contractResource, []);
      setSelectOptions(contractDestination, []);
    }
    contractDelivery.hidden = contractObjective.value !== 'deliver_resource';
    const contractState = issuerAvailability(world, contractIssuer.value);
    contractIssuer.disabled = formLocked;
    contractObjective.disabled = formLocked;
    contractTarget.disabled = formLocked || contractObjective.value !== 'reach_province';
    contractResource.disabled = formLocked;
    contractQuantity.disabled = formLocked;
    contractDestination.disabled = formLocked;
    contractDeadline.disabled = formLocked;
    contractRewardQuantity.disabled = formLocked;
    applyAvailability(contractSubmit, contractReason, contractState, state.busy);

    const sourceAccounts = world ? accountsWithPermission(world, 'account.spend:') : [];
    setSelectOptions(transferSource, sourceAccounts.map((account) => ({
      value: account.accountId,
      label: account.kind === 'settlement' ? `${account.settlementId} · ${account.resourceId} · balance ${account.balance}` : account.accountId,
    })));
    const source = sourceAccounts.find((account) => account.accountId === transferSource.value) ?? null;
    transferResourceLine.textContent = source?.kind === 'settlement'
      ? `Resource: ${source.resourceId}. Destination accounts share this resource.`
      : 'Resource: choose a source account.';
    const destinationAccounts = world && source?.kind === 'settlement'
      ? settlementAccounts(world).filter((account) =>
        account.kind === 'settlement'
        && account.resourceId === source.resourceId
        && account.accountId !== source.accountId)
      : [];
    setSelectOptions(transferDestination, destinationAccounts.map((account) => ({
      value: account.accountId,
      label: `${account.settlementId} · ${account.resourceId} · balance ${account.balance}`,
    })));
    transferSource.disabled = formLocked;
    transferDestination.disabled = formLocked;
    transferQuantity.disabled = formLocked;
    applyAvailability(transferSubmit, transferReason, spendAvailability(world, transferSource.value), state.busy);

    const heldOffices = world
      ? [...world.politics.offices]
        .filter((office) => office.holderId === world.politics.controlledCharacterId)
        .sort((left, right) => compareStableIds(left.officeId, right.officeId))
      : [];
    setSelectOptions(delegationOffice, heldOffices.map((office) => ({
      value: office.officeId,
      label: `${office.officeId} · ${office.settlementId}`,
    })));
    const delegateOptions = world
      ? world.characters
        .filter((character) => character.status === 'living' && character.characterId !== world.politics.controlledCharacterId)
        .sort((left, right) => compareStableIds(left.characterId, right.characterId))
        .map((character) => ({ value: character.characterId, label: character.characterId }))
      : [];
    setSelectOptions(delegationDelegate, delegateOptions);
    const office = heldOffices.find((candidate) => candidate.officeId === delegationOffice.value) ?? null;
    const scoped = office ? officeScopedPermissions(office) : [];
    for (const [index, input] of delegationPermissionInputs.entries()) {
      const permission = scoped[index] ?? '';
      input.value = permission;
      input.disabled = formLocked || permission.length === 0;
      delegationPermissionLabels[index]!.lastChild!.textContent = permission || 'No scoped permission';
    }
    if (world) {
      delegationExpiry.min = String(world.clock.monthIndex);
      const expiry = Number(delegationExpiry.value);
      if (!Number.isInteger(expiry) || expiry < world.clock.monthIndex) delegationExpiry.value = '';
    }
    delegationOffice.disabled = formLocked;
    delegationDelegate.disabled = formLocked;
    delegationExpiry.disabled = formLocked;
    applyAvailability(delegationSubmit, delegationReason, delegationAvailability(world, delegationOffice.value), state.busy);
  };

  const render = (): void => {
    status.textContent = state.status.text;
    status.dataset.tone = state.status.tone;
    refreshButton.disabled = state.busy;
    advanceButton.disabled = state.busy || state.world === null;
    advanceHint.textContent = state.world === null
      ? 'Load an M3 world before advancing.'
      : 'Advance is injected by the integration layer; this view never advances the engine itself.';
    syncSummaryAndLists();
    syncCommandForms();
  };

  const loadWorldData = async (): Promise<void> => {
    const [snapshot, map] = await Promise.all([
      options.query.query({ kind: 'snapshot' }),
      options.query.query({ kind: 'm3_map' }),
    ]);
    if (snapshot.kind !== 'snapshot') throw new Error('M3 query returned an unexpected snapshot result');
    if (map.kind !== 'm3_map') throw new Error('M3 query returned an unexpected map result');
    state.world = snapshot.value.state;
    state.map = map.value;
  };

  const refresh = async (initial: boolean): Promise<void> => {
    if (state.busy || disposed) return;
    state.busy = true;
    setStatus('idle', initial ? 'Loading the M3 world…' : 'Refreshing the M3 world…');
    render();
    try {
      await loadWorldData();
      if (disposed) return;
      state.busy = false;
      updateMapHandle();
      setStatus('ok', `Loaded M3 world ${state.world!.worldId} at revision ${state.world!.revision}.`);
    } catch (error) {
      if (disposed) return;
      state.world = null;
      state.map = null;
      state.selection = null;
      disposeMapHandle();
      state.busy = false;
      setStatus('bad', `M3 view unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
    render();
  };

  const runCommand = async (
    label: string,
    run: () => Promise<M3CommandResult>,
    successText: string,
  ): Promise<void> => {
    if (state.busy || disposed) return;
    state.busy = true;
    setStatus('idle', `${label}…`);
    render();
    let result: M3CommandResult;
    try {
      result = await run();
    } catch (error) {
      if (disposed) return;
      state.busy = false;
      setStatus('bad', `${label} failed: ${error instanceof Error ? error.message : String(error)}`);
      render();
      return;
    }
    if (result.status === 'applied') {
      let refreshError: string | null = null;
      try {
        await loadWorldData();
        updateMapHandle();
      } catch (error) {
        refreshError = error instanceof Error ? error.message : String(error);
        state.world = null;
        state.map = null;
        disposeMapHandle();
      }
      if (disposed) return;
      state.busy = false;
      setStatus(
        refreshError ? 'warn' : 'ok',
        refreshError
          ? `${successText} The command applied, but the world refresh failed: ${refreshError}`
          : `${successText} Revision ${result.revision}.`,
      );
      render();
      return;
    }
    if (result.status === 'duplicate') {
      state.busy = false;
      setStatus('warn', `${label} was already applied; revision stays at ${result.revision}.`);
    } else {
      state.busy = false;
      setStatus('bad', `${label} rejected: ${result.code}: ${result.message}`);
    }
    try {
      await loadWorldData();
      updateMapHandle();
    } catch {
      state.world = null;
      state.map = null;
      disposeMapHandle();
    }
    if (disposed) return;
    render();
  };

  const acceptContract = async (contractId: string): Promise<void> => {
    const world = state.world;
    if (!world) return;
    const character = controlledCharacter(world);
    const contract = world.contracts.find((candidate) => candidate.contractId === contractId);
    if (!character || !contract || !acceptAvailability(world, contract).enabled) return;
    await runCommand('Accept contract', () => options.actions.acceptContract({
      actorId: world.controllerId,
      expectedRevision: world.revision,
      actingCharacterId: character.characterId,
      contractId,
    }), 'Accepted the contract.');
  };

  const startTravel = async (contractId: string): Promise<void> => {
    const world = state.world;
    if (!world) return;
    const character = controlledCharacter(world);
    const contract = world.contracts.find((candidate) => candidate.contractId === contractId);
    if (!character || !contract || !travelAvailability(world, contract).enabled) return;
    await runCommand('Start travel', () => options.actions.startTravel({
      actorId: world.controllerId,
      expectedRevision: world.revision,
      actingCharacterId: character.characterId,
      contractId,
    }), 'Started contract-bound travel.');
  };

  const submitContract = (event: Event): void => {
    event.preventDefault();
    const world = state.world;
    const character = world ? controlledCharacter(world) : null;
    if (!world || !character) return;
    const issuer = world.economy.accounts.find((account) => account.accountId === contractIssuer.value);
    if (!issuer || issuer.kind !== 'settlement') {
      setStatus('bad', 'Choose a settlement issuer account.');
      return;
    }
    const rewardQuantity = Number(contractRewardQuantity.value);
    if (!Number.isInteger(rewardQuantity) || rewardQuantity < 1 || rewardQuantity > 1_000_000_000) {
      setStatus('bad', 'Reward quantity must be a whole number from 1 to 1,000,000,000.');
      return;
    }
    if (rewardQuantity > issuer.balance) {
      setStatus('bad', `Reward ${rewardQuantity} exceeds the issuer account balance ${issuer.balance}.`);
      return;
    }
    const deadlineMonthIndex = Number(contractDeadline.value);
    if (!Number.isInteger(deadlineMonthIndex) || deadlineMonthIndex < world.clock.monthIndex) {
      setStatus('bad', `Deadline must be a whole month index at or after ${world.clock.monthIndex}.`);
      return;
    }
    let objective: M3ContractObjectiveIntent;
    if (contractObjective.value === 'deliver_resource') {
      const quantity = Number(contractQuantity.value);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000_000) {
        setStatus('bad', 'Delivery quantity must be a whole number from 1 to 1,000,000,000.');
        return;
      }
      const destination = world.economy.accounts.find((account) => account.accountId === contractDestination.value);
      if (!destination || destination.kind !== 'settlement' || destination.resourceId !== contractResource.value) {
        setStatus('bad', 'Choose a settlement destination account for the delivery resource.');
        return;
      }
      if (destination.accountId === issuer.accountId) {
        setStatus('bad', 'The delivery destination must differ from the issuer account.');
        return;
      }
      objective = {
        kind: 'deliver_resource',
        resourceId: contractResource.value,
        quantity,
        destinationAccountId: destination.accountId,
      };
    } else {
      const target = state.map?.provinces.find((province) => province.provinceId === contractTarget.value);
      if (!target) {
        setStatus('bad', 'Choose a target province for the travel contract.');
        return;
      }
      objective = { kind: 'reach_province', targetProvinceId: target.provinceId };
    }
    const availability = issuerAvailability(world, issuer.accountId);
    if (!availability.enabled) {
      setStatus('bad', availability.reason);
      return;
    }
    void runCommand('Create contract', () => options.actions.createContract({
      actorId: world.controllerId,
      expectedRevision: world.revision,
      actingCharacterId: character.characterId,
      issuerAccountId: issuer.accountId,
      objective,
      deadlineMonthIndex,
      rewardResourceId: issuer.resourceId,
      rewardQuantity,
    }), 'Created the contract.');
  };

  const submitTransfer = (event: Event): void => {
    event.preventDefault();
    const world = state.world;
    const character = world ? controlledCharacter(world) : null;
    if (!world || !character) return;
    const source = world.economy.accounts.find((account) => account.accountId === transferSource.value);
    const destination = world.economy.accounts.find((account) => account.accountId === transferDestination.value);
    if (!source || source.kind !== 'settlement') {
      setStatus('bad', 'Choose a settlement source account.');
      return;
    }
    if (!destination || destination.kind !== 'settlement'
      || destination.resourceId !== source.resourceId
      || destination.accountId === source.accountId) {
      setStatus('bad', 'Choose a different settlement destination account for the same resource.');
      return;
    }
    const quantity = Number(transferQuantity.value);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000_000) {
      setStatus('bad', 'Transfer quantity must be a whole number from 1 to 1,000,000,000.');
      return;
    }
    const availability = spendAvailability(world, source.accountId);
    if (!availability.enabled) {
      setStatus('bad', availability.reason);
      return;
    }
    void runCommand('Transfer resources', () => options.actions.transferResources({
      actorId: world.controllerId,
      expectedRevision: world.revision,
      actingCharacterId: character.characterId,
      sourceAccountId: source.accountId,
      destinationAccountId: destination.accountId,
      resourceId: source.resourceId,
      quantity,
    }), `Transferred ${quantity} ${source.resourceId}.`);
  };

  const submitDelegation = (event: Event): void => {
    event.preventDefault();
    const world = state.world;
    const character = world ? controlledCharacter(world) : null;
    if (!world || !character) return;
    const office = world.politics.offices.find((candidate) =>
      candidate.officeId === delegationOffice.value && candidate.holderId === character.characterId);
    if (!office) {
      setStatus('bad', 'Only an office the controlled character holds can be delegated.');
      return;
    }
    const delegate = world.characters.find((candidate) => candidate.characterId === delegationDelegate.value);
    if (!delegate || delegate.status !== 'living' || delegate.characterId === character.characterId) {
      setStatus('bad', 'The delegate must be a different living character.');
      return;
    }
    const permissions = delegationPermissionInputs
      .filter((input) => input.checked && input.value.length > 0)
      .map((input) => input.value)
      .sort(compareStableIds);
    if (permissions.length === 0) {
      setStatus('bad', 'Choose at least one settlement-scoped permission to delegate.');
      return;
    }
    const expiryText = delegationExpiry.value.trim();
    const expiresMonthIndex = expiryText.length === 0 ? null : Number(expiryText);
    if (expiresMonthIndex !== null && (!Number.isInteger(expiresMonthIndex) || expiresMonthIndex < world.clock.monthIndex)) {
      setStatus('bad', `Delegation expiry must be a whole month index at or after ${world.clock.monthIndex}, or blank.`);
      return;
    }
    const availability = delegationAvailability(world, office.officeId);
    if (!availability.enabled) {
      setStatus('bad', availability.reason);
      return;
    }
    void runCommand('Set delegation', () => options.actions.setDelegation({
      actorId: world.controllerId,
      expectedRevision: world.revision,
      actingCharacterId: character.characterId,
      officeId: office.officeId,
      delegateId: delegate.characterId,
      permissions,
      expiresMonthIndex,
    }), `Delegated ${permissions.join(', ')}.`);
  };

  const handleAdvance = async (): Promise<void> => {
    if (state.busy || disposed || !state.world) return;
    state.busy = true;
    setStatus('idle', 'Running the injected advance callback…');
    render();
    try {
      await options.onAdvance();
      await loadWorldData();
      if (disposed) return;
      updateMapHandle();
      setStatus('idle', 'Advance callback finished; refreshed the M3 view.');
    } catch (error) {
      if (disposed) return;
      state.world = null;
      state.map = null;
      disposeMapHandle();
      setStatus('bad', `Advance failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    state.busy = false;
    render();
  };

  refreshButton.addEventListener('click', () => void refresh(false));
  advanceButton.addEventListener('click', () => void handleAdvance());
  contractForm.addEventListener('submit', submitContract);
  transferForm.addEventListener('submit', submitTransfer);
  delegationForm.addEventListener('submit', submitDelegation);
  contractIssuer.addEventListener('change', syncCommandForms);
  contractObjective.addEventListener('change', syncCommandForms);
  contractResource.addEventListener('change', syncCommandForms);
  transferSource.addEventListener('change', syncCommandForms);
  delegationOffice.addEventListener('change', syncCommandForms);
  mapFallback.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
    const items = Array.from(mapFallback.children) as HTMLElement[];
    if (items.length === 0) return;
    const target = event.target as HTMLElement | null;
    const current = target ? items.indexOf(target) : -1;
    const next = key === 'Home'
      ? 0
      : key === 'End'
        ? items.length - 1
        : key === 'ArrowDown'
          ? (current < 0 ? 0 : Math.min(items.length - 1, current + 1))
          : (current <= 0 ? 0 : current - 1);
    event.preventDefault();
    items[next]?.focus();
  });
  view.addEventListener('keydown', (event) => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key === 'Escape' && state.selection) {
      event.preventDefault();
      selectEntity(null);
    } else if (keyboard.key === 'Enter' && keyboard.ctrlKey) {
      event.preventDefault();
      void refresh(false);
    }
  });

  render();
  void refresh(true);

  return () => {
    disposed = true;
    disposeMapHandle();
    view.remove();
  };
}
