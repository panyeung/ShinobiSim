import type { WorldLockPort, WorldLockState } from '../persistence/worldLock';
import type { M8BranchListItem, M8SnapshotSummary, M8WorldListItem } from '../persistence/m8Store';
import { hashM8WorldState } from '../simulation/core/m8State';
import {
  M8_LEGENDS_KINDS,
  type M8LegendsKind,
  type M8WorldState,
} from '../simulation/core/m8Types';
import type { LegendsEntryDetail, LegendsListPage } from '../simulation/history/types';
import {
  base64ToBytes,
  isM8CreateCancelled,
  type M8AdvanceProgress,
  type M8ExportResult,
} from '../workers/m8Protocol';
import {
  buildM8AdvanceCommand,
  buildM8SelectStartCharacterCommand,
  m8AdvanceAvailability,
  m8BranchCreateAvailability,
  m8BranchDeleteAvailability,
  m8BranchLabel,
  m8BranchRenameAvailability,
  m8BranchSwitchAvailability,
  m8CharacterDisplayName,
  m8CharacterOptions,
  m8CommandId,
  m8CreateCancelAvailability,
  m8CreateCommandId,
  m8ExportAvailability,
  m8FetchBranchData,
  m8FetchLegendsEntry,
  m8FetchLegendsList,
  m8FetchLegendsOverview,
  m8FileToBase64,
  m8FormatTimestamp,
  m8HistoricalStartAvailability,
  m8HistoricalStartMonthsFromValue,
  m8HistoricalStartOptions,
  m8ImportAvailability,
  m8ReadStorageEstimate,
  m8SelectStartCharacterAvailability,
  m8SnapshotCreateAvailability,
  m8SnapshotDeleteAvailability,
  m8SnapshotRestoreAvailability,
  M8_ADVANCE_MONTH_OPTIONS,
  type M8ActionFlags,
  type M8Availability,
  type M8ClientPort,
  type M8LockPhase,
  type M8OptionSpec,
  type M8Scope,
  type M8ViewData,
} from './m8App';
import {
  describeM8Error,
  localizeM8EventType,
  localizeM8LegendsKey,
  localizeM8LegendsKind,
  localizeM8Rejection,
  localizeM8Text,
  type M8UiTextKey,
} from './m8Localization';

type Tone = 'idle' | 'good' | 'bad' | 'warn';

interface StatusState {
  tone: Tone;
  text: string;
}

interface EntryTitleCache {
  readonly title: string;
  readonly subtitle: string;
}

interface ViewState {
  scope: M8Scope;
  data: M8ViewData | null;
  lockState: M8LockPhase;
  status: StatusState;
  busy: boolean;
  advancing: boolean;
  refreshing: boolean;
  commandSequence: number;
  createSequence: number;
  activeAdvanceId: string | null;
  selectAdvanceMonths: number;
  advanceProgressText: string;
  newSeed: string;
  newMonths: string;
  creating: boolean;
  activeCreateId: string | null;
  createProgressText: string;
  storedWorlds: readonly M8WorldListItem[];
  storedLoaded: boolean;
  selectedCharacterId: string;
  snapshotLabel: string;
  restoreLabel: string;
  branchLabel: string;
  branchFrom: string;
  renameLabels: Record<string, string>;
  legendsOpened: boolean;
  legendsKind: M8LegendsKind;
  legendsList: LegendsListPage | null;
  legendsEntry: LegendsEntryDetail | null;
  legendsEntryTitles: Record<string, EntryTitleCache>;
  exportResult: M8ExportResult | null;
}

export interface M8ViewOptions {
  readonly branchId?: string;
  readonly onBack: () => void;
  readonly worldLock?: WorldLockPort;
  readonly onWorldActivated?: (worldId: string) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  return document.createElement(tag);
}

function makeText(
  tag: 'p' | 'span' | 'li' | 'h1' | 'h2' | 'h3' | 'td' | 'th' | 'strong',
  key: M8UiTextKey,
  params?: Readonly<Record<string, string | number>>,
  testId?: string,
): HTMLElement {
  const element = el(tag);
  element.textContent = localizeM8Text(key, params);
  if (testId !== undefined) element.dataset.testid = testId;
  return element;
}

function textEl(
  tag: 'p' | 'span' | 'div' | 'strong' | 'h3' | 'li',
  text: string,
  testId?: string,
  className?: string,
): HTMLElement {
  const element = el(tag);
  element.textContent = text;
  if (testId !== undefined) element.dataset.testid = testId;
  if (className !== undefined) element.className = className;
  return element;
}

function makeButton(key: M8UiTextKey, testId: string): HTMLButtonElement {
  const button = el('button');
  button.type = 'button';
  button.dataset.testid = testId;
  button.textContent = localizeM8Text(key);
  return button;
}

function rawButton(text: string, testId: string): HTMLButtonElement {
  const button = el('button');
  button.type = 'button';
  button.dataset.testid = testId;
  button.textContent = text;
  return button;
}

function makeSelect(
  testId: string,
  options: readonly M8OptionSpec[],
  selected: string,
  onChange: (value: string) => void,
): HTMLSelectElement {
  const select = el('select');
  select.dataset.testid = testId;
  replaceSelectOptions(select, options, selected);
  select.addEventListener('change', () => onChange(select.value));
  return select;
}

function replaceSelectOptions(select: HTMLSelectElement, options: readonly M8OptionSpec[], selected: string): void {
  const resolved = options.some((option) => option.value === selected)
    ? selected
    : options[0]?.value ?? '';
  select.replaceChildren(...options.map((spec) => {
    const option = el('option');
    option.value = spec.value;
    option.textContent = spec.label;
    option.selected = spec.value === resolved;
    return option;
  }));
  select.value = resolved;
}

function field(labelKey: M8UiTextKey, control: HTMLElement): HTMLElement {
  const wrapper = el('label');
  wrapper.className = 'm6-field';
  const caption = el('span');
  caption.textContent = localizeM8Text(labelKey);
  wrapper.append(caption, control);
  return wrapper;
}

function domId(prefix: string, raw: string): string {
  return `${prefix}-${raw.replace(/[^A-Za-z0-9]+/g, '-')}`;
}

function sameScope(left: M8Scope, right: M8Scope): boolean {
  return left.worldId === right.worldId && left.branchId === right.branchId;
}

function paginationAvailability(direction: 'prev' | 'next', list: LegendsListPage | null): M8Availability {
  if (list === null || list.totalPages === 0) {
    return { enabled: false, reason: localizeM8Text('m8.legends.reason.emptyKind') };
  }
  if (direction === 'prev') {
    return list.page <= 0
      ? { enabled: false, reason: localizeM8Text('m8.legends.reason.firstPage') }
      : { enabled: true, reason: '' };
  }
  return list.page + 1 >= list.totalPages
    ? { enabled: false, reason: localizeM8Text('m8.legends.reason.lastPage') }
    : { enabled: true, reason: '' };
}

export function mountM8Playtest(
  root: HTMLElement,
  client: M8ClientPort,
  initialState: M8WorldState,
  options: M8ViewOptions,
): () => void {
  const initialScope: M8Scope = {
    worldId: initialState.worldId,
    branchId: options.branchId ?? 'main',
  };
  const worldLock = options.worldLock;
  const state: ViewState = {
    scope: initialScope,
    data: null,
    lockState: worldLock === undefined ? 'owned' : 'pending',
    status: { tone: 'idle', text: localizeM8Text('m8.status.loading') },
    busy: false,
    advancing: false,
    refreshing: false,
    commandSequence: 0,
    createSequence: 0,
    activeAdvanceId: null,
    selectAdvanceMonths: M8_ADVANCE_MONTH_OPTIONS[0],
    advanceProgressText: localizeM8Text('m8.advance.idle'),
    newSeed: 'm8-campaign-1',
    newMonths: '0',
    creating: false,
    activeCreateId: null,
    createProgressText: localizeM8Text('m8.historicalStart.idle'),
    storedWorlds: [],
    storedLoaded: false,
    selectedCharacterId: '',
    snapshotLabel: '',
    restoreLabel: '',
    branchLabel: '',
    branchFrom: 'head',
    renameLabels: {},
    legendsOpened: false,
    legendsKind: M8_LEGENDS_KINDS[0],
    legendsList: null,
    legendsEntry: null,
    legendsEntryTitles: {},
    exportResult: null,
  };
  let disposed = false;
  let rowUpdaters: Array<() => void> = [];

  function flags(): M8ActionFlags {
    return {
      busy: state.busy,
      advancing: state.advancing,
      refreshing: state.refreshing,
      lockState: state.lockState,
    };
  }

  function isMainBranch(): boolean {
    return state.scope.branchId === 'main';
  }

  async function acquireLock(scope: M8Scope): Promise<M8LockPhase> {
    if (worldLock === undefined) return 'owned';
    try {
      return await worldLock.acquire(`${scope.worldId}:${scope.branchId}`);
    } catch {
      return 'unavailable';
    }
  }

  function resetLegends(): void {
    state.legendsOpened = false;
    state.legendsList = null;
    state.legendsEntry = null;
  }

  function normalizeSelections(): void {
    const data = state.data;
    if (!data) return;
    const candidates = m8CharacterOptions(data.state);
    if (!candidates.some((candidate) => candidate.value === state.selectedCharacterId)) {
      const controlled = data.state.politics.controlledCharacterId === null
        ? null
        : String(data.state.politics.controlledCharacterId);
      state.selectedCharacterId = candidates.find((candidate) => candidate.value !== controlled)?.value
        ?? candidates[0]?.value
        ?? '';
    }
    const snapshotIds = data.snapshots.map((snapshot) => snapshot.snapshotId);
    if (state.branchFrom !== 'head' && !snapshotIds.includes(state.branchFrom)) state.branchFrom = 'head';
    for (const branch of data.branches) {
      if (state.renameLabels[branch.branchId] === undefined) state.renameLabels[branch.branchId] = branch.label;
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Skeleton                                                                */
  /* ----------------------------------------------------------------------- */

  const view = el('div');
  view.className = 'm8-view m6-view';
  view.dataset.testid = 'm8-view';

  const header = el('header');
  const title = makeText('h1', 'm8.title');
  const subtitle = makeText('p', 'm8.subtitle');
  subtitle.className = 'subtitle';
  const statusElement = el('p');
  statusElement.className = 'status m6-status';
  statusElement.dataset.testid = 'm8-status';
  statusElement.dataset.tone = 'idle';
  statusElement.setAttribute('role', 'status');
  statusElement.setAttribute('aria-live', 'polite');
  const lockStateElement = el('p');
  lockStateElement.className = 'lock-state';
  lockStateElement.dataset.testid = 'm8-lock-state';
  lockStateElement.setAttribute('role', 'status');
  lockStateElement.setAttribute('aria-live', 'polite');
  const backButton = makeButton('m8.back', 'm8-back');
  backButton.addEventListener('click', () => options.onBack());
  header.append(title, subtitle, statusElement, lockStateElement, backButton);
  view.append(header);

  /* World header panel ----------------------------------------------------- */

  const worldSection = el('section');
  worldSection.className = 'card m6-panel m8-panel';
  worldSection.dataset.testid = 'm8-world';
  worldSection.setAttribute('aria-labelledby', 'm8-world-heading');
  const worldHeading = el('h2');
  worldHeading.id = 'm8-world-heading';
  worldHeading.textContent = localizeM8Text('m8.section.world');
  worldSection.append(worldHeading);

  const worldSummary = el('p');
  worldSummary.dataset.testid = 'm8-world-summary';
  const worldControlled = el('p');
  worldControlled.dataset.testid = 'm8-world-controlled';
  const worldBranch = el('p');
  worldBranch.dataset.testid = 'm8-world-branch';
  const worldHash = el('p');
  worldHash.dataset.testid = 'm8-world-hash';
  const advanceMonthsSelect = makeSelect(
    'm8-advance-months',
    M8_ADVANCE_MONTH_OPTIONS.map((months) => ({
      value: String(months),
      label: localizeM8Text('m8.advance.monthsOption', { months }),
    })),
    String(state.selectAdvanceMonths),
    (value) => {
      state.selectAdvanceMonths = Number(value) || M8_ADVANCE_MONTH_OPTIONS[0];
      refreshActionStates();
    },
  );
  const advanceButtons = el('div');
  advanceButtons.className = 'buttons';
  const advanceButton = makeButton('m8.advance.run', 'm8-advance');
  const cancelAdvanceButton = makeButton('m8.advance.cancel', 'm8-cancel-advance');
  advanceButton.setAttribute('aria-describedby', 'm8-advance-reason');
  cancelAdvanceButton.setAttribute('aria-describedby', 'm8-cancel-advance-reason');
  advanceButtons.append(advanceButton, cancelAdvanceButton);
  const advanceReason = el('p');
  advanceReason.className = 'action-reason m6-reason';
  advanceReason.dataset.testid = 'm8-advance-reason';
  advanceReason.setAttribute('id', 'm8-advance-reason');
  const cancelAdvanceReason = el('p');
  cancelAdvanceReason.className = 'action-reason m6-reason';
  cancelAdvanceReason.dataset.testid = 'm8-cancel-advance-reason';
  cancelAdvanceReason.setAttribute('id', 'm8-cancel-advance-reason');
  const advanceProgress = el('p');
  advanceProgress.dataset.testid = 'm8-advance-progress';
  advanceProgress.setAttribute('aria-live', 'polite');
  const recentHeading = makeText('h3', 'm8.recentEvents.heading');
  const recentEvents = el('div');
  recentEvents.className = 'm6-event-list';
  recentEvents.dataset.testid = 'm8-recent-events';
  worldSection.append(
    worldSummary, worldControlled, worldBranch, worldHash,
    field('m8.view.advanceMonthsLabel', advanceMonthsSelect),
    advanceButtons, advanceReason, cancelAdvanceReason, advanceProgress,
    recentHeading, recentEvents,
  );

  const layout = el('div');
  layout.className = 'm8-layout m6-layout';
  layout.dataset.testid = 'm8-layout';
  const columnLeft = el('div');
  columnLeft.className = 'm8-column m6-column';
  const columnRight = el('div');
  columnRight.className = 'm8-column m6-column';
  layout.append(columnLeft, columnRight);

  const makeSection = (testId: string, headingId: string, headingKey: M8UiTextKey): HTMLElement => {
    const section = el('section');
    section.className = 'card m6-panel m8-panel';
    section.dataset.testid = testId;
    section.setAttribute('aria-labelledby', headingId);
    const heading = el('h2');
    heading.id = headingId;
    heading.textContent = localizeM8Text(headingKey);
    section.append(heading);
    return section;
  };

  /* Section 1: historical-start creation ----------------------------------- */

  const historicalSection = makeSection('m8-historical-start', 'm8-historical-start-heading', 'm8.historicalStart.section');
  const historicalDescription = makeText('p', 'm8.historicalStart.description');
  historicalDescription.className = 'm6-table-label';
  const newSeedInput = el('input');
  newSeedInput.type = 'text';
  newSeedInput.autocomplete = 'off';
  newSeedInput.dataset.testid = 'm8-new-seed';
  newSeedInput.value = state.newSeed;
  newSeedInput.addEventListener('input', () => {
    state.newSeed = newSeedInput.value;
    refreshActionStates();
  });
  const histStartSelect = makeSelect(
    'm8-new-historical-start',
    m8HistoricalStartOptions(),
    state.newMonths,
    (value) => {
      state.newMonths = value;
      refreshActionStates();
    },
  );
  const historicalButtons = el('div');
  historicalButtons.className = 'buttons';
  const createWorldButton = makeButton('m8.historicalStart.create', 'm8-create-world');
  const cancelCreateButton = makeButton('m8.historicalStart.cancel', 'm8-cancel-create');
  createWorldButton.setAttribute('aria-describedby', 'm8-create-world-reason');
  cancelCreateButton.setAttribute('aria-describedby', 'm8-cancel-create-reason');
  historicalButtons.append(createWorldButton, cancelCreateButton);
  const createWorldReason = el('p');
  createWorldReason.className = 'action-reason m6-reason';
  createWorldReason.dataset.testid = 'm8-create-world-reason';
  createWorldReason.setAttribute('id', 'm8-create-world-reason');
  const cancelCreateReason = el('p');
  cancelCreateReason.className = 'action-reason m6-reason';
  cancelCreateReason.dataset.testid = 'm8-cancel-create-reason';
  cancelCreateReason.setAttribute('id', 'm8-cancel-create-reason');
  const createProgress = el('p');
  createProgress.dataset.testid = 'm8-create-progress';
  createProgress.setAttribute('aria-live', 'polite');
  const storedHeading = makeText('h3', 'm8.entry.storedHeading');
  const storedRefreshButton = makeButton('m8.entry.refreshStored', 'm8-stored-refresh');
  const storedList = el('div');
  storedList.dataset.testid = 'm8-stored-list';
  historicalSection.append(
    historicalDescription,
    field('m8.historicalStart.seedLabel', newSeedInput),
    field('m8.historicalStart.label', histStartSelect),
    historicalButtons,
    createWorldReason, cancelCreateReason, createProgress,
    storedHeading, storedRefreshButton, storedList,
  );

  /* Section 2: start-character selection ----------------------------------- */

  const selectSection = makeSection('m8-select-character', 'm8-select-heading', 'm8.select.section');
  const selectDescription = makeText('p', 'm8.select.description');
  selectDescription.className = 'm6-table-label';
  const selectCurrent = el('p');
  selectCurrent.dataset.testid = 'm8-select-current';
  const candidateSelect = el('select');
  candidateSelect.dataset.testid = 'm8-select-candidate';
  candidateSelect.addEventListener('change', () => {
    state.selectedCharacterId = candidateSelect.value;
    refreshActionStates();
  });
  const selectConfirmButton = makeButton('m8.select.confirm', 'm8-select-confirm');
  selectConfirmButton.setAttribute('aria-describedby', 'm8-select-reason');
  const selectReason = el('p');
  selectReason.className = 'action-reason m6-reason';
  selectReason.dataset.testid = 'm8-select-reason';
  selectReason.setAttribute('id', 'm8-select-reason');
  const selectApplied = el('p');
  selectApplied.dataset.testid = 'm8-select-applied';
  selectApplied.setAttribute('aria-live', 'polite');
  selectSection.append(
    selectDescription, selectCurrent,
    field('m8.select.candidateLabel', candidateSelect),
    selectConfirmButton, selectReason, selectApplied,
  );

  /* Section 3: snapshots ---------------------------------------------------- */

  const snapshotsSection = makeSection('m8-snapshots', 'm8-snapshots-heading', 'm8.snapshots.section');
  const snapshotsDescription = makeText('p', 'm8.snapshots.description');
  snapshotsDescription.className = 'm6-table-label';
  const snapshotLabelInput = el('input');
  snapshotLabelInput.type = 'text';
  snapshotLabelInput.autocomplete = 'off';
  snapshotLabelInput.dataset.testid = 'm8-snapshot-label';
  snapshotLabelInput.addEventListener('input', () => {
    state.snapshotLabel = snapshotLabelInput.value;
    refreshActionStates();
  });
  const snapshotCreateButton = makeButton('m8.snapshots.create', 'm8-snapshot-create');
  snapshotCreateButton.setAttribute('aria-describedby', 'm8-snapshot-create-reason');
  const snapshotCreateReason = el('p');
  snapshotCreateReason.className = 'action-reason m6-reason';
  snapshotCreateReason.dataset.testid = 'm8-snapshot-create-reason';
  snapshotCreateReason.setAttribute('id', 'm8-snapshot-create-reason');
  const storageEstimate = el('p');
  storageEstimate.className = 'm6-table-label';
  storageEstimate.dataset.testid = 'm8-storage-estimate';
  const snapshotsList = el('div');
  snapshotsList.dataset.testid = 'm8-snapshots-list';
  const restoreLabelInput = el('input');
  restoreLabelInput.type = 'text';
  restoreLabelInput.autocomplete = 'off';
  restoreLabelInput.dataset.testid = 'm8-restore-label';
  restoreLabelInput.addEventListener('input', () => {
    state.restoreLabel = restoreLabelInput.value;
    refreshActionStates();
  });
  snapshotsSection.append(
    snapshotsDescription,
    field('m8.snapshots.labelLabel', snapshotLabelInput),
    snapshotCreateButton, snapshotCreateReason,
    storageEstimate, snapshotsList,
    field('m8.snapshots.restoreLabelLabel', restoreLabelInput),
  );

  /* Section 4: branches ----------------------------------------------------- */

  const branchesSection = makeSection('m8-branches', 'm8-branches-heading', 'm8.branches.section');
  const branchesDescription = makeText('p', 'm8.branches.description');
  branchesDescription.className = 'm6-table-label';
  const branchesList = el('div');
  branchesList.dataset.testid = 'm8-branches-list';
  const branchCreateHeading = makeText('h3', 'm8.branches.createHeading');
  const branchLabelInput = el('input');
  branchLabelInput.type = 'text';
  branchLabelInput.autocomplete = 'off';
  branchLabelInput.dataset.testid = 'm8-branch-label';
  branchLabelInput.addEventListener('input', () => {
    state.branchLabel = branchLabelInput.value;
    refreshActionStates();
  });
  const branchFromSelect = makeSelect(
    'm8-branch-from',
    [{ value: 'head', label: localizeM8Text('m8.branches.fromHead') }],
    state.branchFrom,
    (value) => {
      state.branchFrom = value;
      refreshActionStates();
    },
  );
  const branchCreateButton = makeButton('m8.branches.create', 'm8-branch-create');
  branchCreateButton.setAttribute('aria-describedby', 'm8-branch-create-reason');
  const branchCreateReason = el('p');
  branchCreateReason.className = 'action-reason m6-reason';
  branchCreateReason.dataset.testid = 'm8-branch-create-reason';
  branchCreateReason.setAttribute('id', 'm8-branch-create-reason');
  branchesSection.append(
    branchesDescription, branchesList, branchCreateHeading,
    field('m8.branches.labelLabel', branchLabelInput),
    field('m8.branches.fromLabel', branchFromSelect),
    branchCreateButton, branchCreateReason,
  );

  /* Section 5: Legends ------------------------------------------------------ */

  const legendsSection = makeSection('m8-legends', 'm8-legends-heading', 'm8.legends.section');
  const historyGap = el('p');
  historyGap.className = 'action-reason m6-reason';
  historyGap.dataset.testid = 'm8-legends-history-gap';
  historyGap.setAttribute('role', 'status');
  historyGap.hidden = true;
  const legendsDescription = makeText('p', 'm8.legends.description');
  legendsDescription.className = 'm6-table-label';
  const overviewHeading = makeText('h3', 'm8.legends.overviewHeading');
  const overviewRange = el('p');
  overviewRange.className = 'm6-table-label';
  overviewRange.dataset.testid = 'm8-legends-overview-range';
  const overviewList = el('div');
  overviewList.dataset.testid = 'm8-legends-overview';
  const listHeading = makeText('h3', 'm8.legends.listHeading');
  const listPageText = el('p');
  listPageText.className = 'm6-table-label';
  listPageText.dataset.testid = 'm8-legends-page';
  const legendsList = el('div');
  legendsList.className = 'm8-legends-list m6-list';
  legendsList.dataset.testid = 'm8-legends-list';
  const legendsEmpty = el('p');
  legendsEmpty.dataset.testid = 'm8-legends-empty';
  legendsEmpty.hidden = true;
  const pagerButtons = el('div');
  pagerButtons.className = 'buttons';
  const prevPageButton = makeButton('m8.legends.prevPage', 'm8-legends-prev');
  const nextPageButton = makeButton('m8.legends.nextPage', 'm8-legends-next');
  prevPageButton.setAttribute('aria-describedby', 'm8-legends-prev-reason');
  nextPageButton.setAttribute('aria-describedby', 'm8-legends-next-reason');
  pagerButtons.append(prevPageButton, nextPageButton);
  const prevPageReason = el('p');
  prevPageReason.className = 'action-reason m6-reason';
  prevPageReason.dataset.testid = 'm8-legends-prev-reason';
  prevPageReason.setAttribute('id', 'm8-legends-prev-reason');
  const nextPageReason = el('p');
  nextPageReason.className = 'action-reason m6-reason';
  nextPageReason.dataset.testid = 'm8-legends-next-reason';
  nextPageReason.setAttribute('id', 'm8-legends-next-reason');
  const detailHeading = makeText('h3', 'm8.legends.detailHeading');
  const legendsDetail = el('div');
  legendsDetail.dataset.testid = 'm8-legends-detail';
  legendsSection.append(
    historyGap, legendsDescription,
    overviewHeading, overviewRange, overviewList,
    listHeading, listPageText, legendsList, legendsEmpty,
    pagerButtons, prevPageReason, nextPageReason,
    detailHeading, legendsDetail,
  );

  /* Section 6: export / import --------------------------------------------- */

  const shareSection = makeSection('m8-share', 'm8-share-heading', 'm8.share.section');
  const privacyNotice = makeText('p', 'm8.share.privacy');
  privacyNotice.className = 'm6-table-label';
  privacyNotice.dataset.testid = 'm8-share-privacy';
  const exportHeading = makeText('h3', 'm8.share.exportHeading');
  const exportDescription = makeText('p', 'm8.share.exportDescription');
  exportDescription.className = 'm6-table-label';
  const exportButton = makeButton('m8.share.export', 'm8-export');
  exportButton.setAttribute('aria-describedby', 'm8-export-reason');
  const exportReason = el('p');
  exportReason.className = 'action-reason m6-reason';
  exportReason.dataset.testid = 'm8-export-reason';
  exportReason.setAttribute('id', 'm8-export-reason');
  const exportResult = el('p');
  exportResult.className = 'm6-export-output';
  exportResult.dataset.testid = 'm8-export-result';
  const importHeading = makeText('h3', 'm8.share.importHeading');
  const importDescription = makeText('p', 'm8.share.importDescription');
  importDescription.className = 'm6-table-label';
  const importButton = makeButton('m8.share.import', 'm8-import');
  importButton.setAttribute('aria-describedby', 'm8-import-reason');
  const importReason = el('p');
  importReason.className = 'action-reason m6-reason';
  importReason.dataset.testid = 'm8-import-reason';
  importReason.setAttribute('id', 'm8-import-reason');
  const importFileInput = el('input');
  importFileInput.type = 'file';
  importFileInput.accept = '.gz,.shinobi,.json,application/gzip,application/json';
  importFileInput.className = 'm6-visually-hidden';
  importFileInput.dataset.testid = 'm8-import-file';
  importFileInput.setAttribute('aria-label', localizeM8Text('m8.share.importFileLabel'));
  shareSection.append(
    privacyNotice,
    exportHeading, exportDescription, exportButton, exportReason, exportResult,
    importHeading, importDescription, importButton, importReason, importFileInput,
  );

  columnLeft.append(historicalSection, selectSection, snapshotsSection);
  columnRight.append(branchesSection, legendsSection, shareSection);
  view.append(worldSection, layout);
  root.replaceChildren(view);

  /* ----------------------------------------------------------------------- */
  /* Operations                                                              */
  /* ----------------------------------------------------------------------- */

  async function loadStoredList(): Promise<void> {
    try {
      const items = await client.listStored();
      if (disposed) return;
      state.storedWorlds = items;
      state.storedLoaded = true;
    } catch {
      state.storedLoaded = true;
    }
    if (!disposed) render();
  }

  async function refreshViewWithState(scope: M8Scope, nextState: M8WorldState): Promise<void> {
    try {
      const { branches, snapshots } = await m8FetchBranchData(client, scope);
      const legendsOverview = await m8FetchLegendsOverview(client);
      const storageEstimate = await m8ReadStorageEstimate();
      if (disposed || !sameScope(scope, state.scope)) return;
      state.data = { state: nextState, branches, snapshots, legendsOverview, storageEstimate };
      normalizeSelections();
    } catch (error) {
      if (!disposed && sameScope(scope, state.scope)) {
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.status.loadFailed', { message: describeM8Error(error) }),
        };
      }
    }
  }

  async function reloadStateAndRefresh(scope: M8Scope): Promise<void> {
    state.refreshing = true;
    try {
      const nextState = await client.load(scope.worldId, scope.branchId);
      if (disposed || !sameScope(scope, state.scope)) return;
      await refreshViewWithState(scope, nextState);
    } catch (error) {
      if (!disposed && sameScope(scope, state.scope)) {
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.status.loadFailed', { message: describeM8Error(error) }),
        };
      }
    } finally {
      state.refreshing = false;
    }
  }

  async function refreshCurrentScope(scope: M8Scope): Promise<void> {
    const current = state.data;
    if (current === null) return;
    await refreshViewWithState(scope, current.state);
  }

  function setCreateProgress(progress: M8AdvanceProgress): void {
    state.createProgressText = localizeM8Text('m8.historicalStart.progress', {
      completed: progress.completedMonths,
      total: progress.totalMonths,
      monthIndex: progress.monthIndex,
      revision: progress.revision,
    });
  }

  async function runCreateWorld(): Promise<void> {
    const seed = newSeedInput.value;
    const months = m8HistoricalStartMonthsFromValue(histStartSelect.value);
    const availability = m8HistoricalStartAvailability(seed, months, flags());
    if (!availability.enabled || months === null) return;
    const trimmedSeed = seed.trim();
    state.creating = true;
    state.createSequence += 1;
    const commandId = m8CreateCommandId(trimmedSeed, months, state.createSequence);
    state.activeCreateId = commandId;
    setCreateProgress({ completedMonths: 0, totalMonths: months, revision: 0, monthIndex: 0 });
    render();
    try {
      const result = await client.create(
        trimmedSeed,
        undefined,
        months,
        (progress) => {
          setCreateProgress(progress);
          if (!disposed) render();
        },
        commandId,
      );
      if (isM8CreateCancelled(result)) {
        const text = localizeM8Text('m8.historicalStart.cancelled', {
          completed: result.monthsCompleted,
          total: result.totalMonths,
        });
        state.createProgressText = text;
        state.status = { tone: 'warn', text };
        await loadStoredList();
      } else {
        const nextScope: M8Scope = { worldId: result.worldId, branchId: 'main' };
        state.lockState = await acquireLock(nextScope);
        state.scope = nextScope;
        resetLegends();
        state.data = null;
        state.selectedCharacterId = '';
        state.snapshotLabel = '';
        state.restoreLabel = '';
        state.branchLabel = '';
        state.branchFrom = 'head';
        state.renameLabels = {};
        state.exportResult = null;
        const text = localizeM8Text('m8.historicalStart.created', { month: result.clock.monthIndex });
        state.createProgressText = text;
        state.status = { tone: 'good', text };
        options.onWorldActivated?.(result.worldId);
        await refreshViewWithState(nextScope, result);
        await loadStoredList();
      }
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.create.failed', { message: describeM8Error(error) }),
      };
    } finally {
      state.creating = false;
      state.activeCreateId = null;
      if (!disposed) render();
    }
  }

  function runCancelCreate(): void {
    if (state.activeCreateId === null) return;
    const commandId = state.activeCreateId;
    void client.cancel(commandId).catch(() => undefined);
  }

  async function openStoredWorld(worldId: string, branchId: string): Promise<void> {
    if (!m8ImportAvailability(flags()).enabled) return;
    const nextScope: M8Scope = { worldId, branchId };
    state.busy = true;
    render();
    try {
      state.lockState = await acquireLock(nextScope);
      const loaded = await client.load(nextScope.worldId, nextScope.branchId);
      state.scope = nextScope;
      resetLegends();
      state.selectedCharacterId = '';
      state.snapshotLabel = '';
      state.restoreLabel = '';
      state.branchLabel = '';
      state.branchFrom = 'head';
      state.renameLabels = {};
      state.exportResult = null;
      state.status = {
        tone: 'good',
        text: localizeM8Text('m8.branches.switched', {
          label: branchId === 'main' ? localizeM8Text('m8.branches.mainLabel') : localizeM8Text('m8.branches.unknown'),
          month: loaded.clock.monthIndex,
          revision: loaded.revision,
        }),
      };
      await refreshViewWithState(nextScope, loaded);
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.status.loadFailed', { message: describeM8Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runSelectCharacter(): Promise<void> {
    if (state.data === null) return;
    const selected = candidateSelect.value;
    state.selectedCharacterId = selected;
    const availability = m8SelectStartCharacterAvailability(
      state.data.state,
      selected,
      isMainBranch(),
      flags(),
    );
    if (!availability.enabled) return;
    const scope = state.scope;
    const revision = state.data.state.revision;
    const commandId = m8CommandId(scope.worldId, scope.branchId, revision, 'select_start_character', ++state.commandSequence);
    const nameBefore = m8CharacterDisplayName(state.data.state, selected);
    state.busy = true;
    render();
    try {
      const result = await client.command(buildM8SelectStartCharacterCommand({ commandId, characterId: selected }));
      if (disposed || !sameScope(scope, state.scope)) return;
      if (result.status === 'applied') {
        const text = localizeM8Text('m8.select.applied', { name: nameBefore });
        state.status = { tone: 'good', text };
        selectApplied.textContent = text;
        resetLegends();
        await reloadStateAndRefresh(scope);
      } else if (result.status === 'rejected') {
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.select.rejected', { reason: localizeM8Rejection(result.code) }),
        };
      } else if (result.status === 'duplicate') {
        state.status = { tone: 'idle', text: localizeM8Text('m8.advance.duplicate') };
      } else {
        state.status = { tone: 'warn', text: localizeM8Text('m8.advance.appliedStatus') };
      }
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.select.rejected', { reason: describeM8Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runAdvance(): Promise<void> {
    if (state.data === null) return;
    const months = Number(advanceMonthsSelect.value) || M8_ADVANCE_MONTH_OPTIONS[0];
    state.selectAdvanceMonths = months;
    const availability = m8AdvanceAvailability(state.data.state, months, flags());
    if (!availability.enabled) return;
    const controlled = state.data.state.politics.controlledCharacterId;
    if (controlled === null) return;
    const actorId = String(controlled);
    const scope = state.scope;
    const revision = state.data.state.revision;
    state.advancing = true;
    const commandId = m8CommandId(scope.worldId, scope.branchId, revision, 'advance', ++state.commandSequence);
    state.activeAdvanceId = commandId;
    state.advanceProgressText = localizeM8Text('m8.advance.progress', {
      completed: 0,
      total: months,
      revision,
      monthIndex: state.data.state.clock.monthIndex,
    });
    render();
    try {
      const command = buildM8AdvanceCommand({ commandId, actorId, expectedRevision: revision, months });
      const result = await client.advance(command, (progress) => {
        state.advanceProgressText = localizeM8Text('m8.advance.progress', {
          completed: progress.completedMonths,
          total: progress.totalMonths,
          revision: progress.revision,
          monthIndex: progress.monthIndex,
        });
        if (!disposed) render();
      });
      if (disposed || !sameScope(scope, state.scope)) return;
      if (result.status === 'applied') {
        const text = localizeM8Text('m8.advance.applied', { months });
        state.advanceProgressText = text;
        state.status = { tone: 'good', text };
        resetLegends();
        await reloadStateAndRefresh(scope);
      } else if (result.status === 'interrupted') {
        const reason = result.pauseReason === 'CONTROLLED_CHARACTER_DIED'
          ? localizeM8Text('m8.advance.pauseControlledDied')
          : localizeM8Text('m8.advance.pauseFocusedDied');
        const text = localizeM8Text('m8.advance.interrupted', { months, reason });
        state.advanceProgressText = text;
        state.status = { tone: 'warn', text };
        resetLegends();
        await reloadStateAndRefresh(scope);
      } else if (result.status === 'cancelled') {
        const text = localizeM8Text('m8.advance.cancelled', {
          completed: result.monthsCompleted,
          total: result.monthsRequested,
        });
        state.advanceProgressText = text;
        state.status = { tone: 'warn', text };
        resetLegends();
        await reloadStateAndRefresh(scope);
      } else if (result.status === 'rejected') {
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.advance.rejected', { reason: localizeM8Rejection(result.code) }),
        };
      } else {
        state.status = { tone: 'idle', text: localizeM8Text('m8.advance.duplicate') };
      }
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.advance.rejected', { reason: describeM8Error(error) }),
      };
    } finally {
      state.activeAdvanceId = null;
      state.advancing = false;
      if (!disposed) render();
    }
  }

  function runCancelAdvance(): void {
    if (state.activeAdvanceId === null) return;
    const commandId = state.activeAdvanceId;
    void client.cancel(commandId).catch(() => undefined);
  }

  async function runCreateSnapshot(): Promise<void> {
    if (state.data === null) return;
    const label = snapshotLabelInput.value;
    const availability = m8SnapshotCreateAvailability(state.data.snapshots, label, flags());
    if (!availability.enabled) return;
    const scope = state.scope;
    const trimmed = label.trim();
    state.busy = true;
    render();
    try {
      const summary = await client.createSnapshot({
        worldId: scope.worldId,
        branchId: scope.branchId,
        label: trimmed,
      });
      if (disposed || !sameScope(scope, state.scope)) return;
      state.status = {
        tone: 'good',
        text: localizeM8Text('m8.snapshots.created', { label: summary.label, revision: summary.revision }),
      };
      state.snapshotLabel = '';
      snapshotLabelInput.value = '';
      await refreshCurrentScope(scope);
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.snapshots.failed', { message: describeM8Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runDeleteSnapshot(snapshotId: string): Promise<void> {
    if (state.data === null) return;
    const availability = m8SnapshotDeleteAvailability(state.data.snapshots, snapshotId, flags());
    if (!availability.enabled) return;
    const scope = state.scope;
    const label = state.data.snapshots.find((snapshot) => snapshot.snapshotId === snapshotId)?.label ?? '';
    state.busy = true;
    render();
    try {
      await client.deleteSnapshot({ worldId: scope.worldId, branchId: scope.branchId, snapshotId });
      if (disposed || !sameScope(scope, state.scope)) return;
      state.status = { tone: 'good', text: localizeM8Text('m8.snapshots.deleted', { label }) };
      await refreshCurrentScope(scope);
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.snapshots.failed', { message: describeM8Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runRestoreSnapshot(snapshotId: string): Promise<void> {
    if (state.data === null) return;
    const label = restoreLabelInput.value;
    const availability = m8SnapshotRestoreAvailability(
      state.data.branches,
      state.data.snapshots,
      snapshotId,
      label,
      flags(),
    );
    if (!availability.enabled) return;
    const scope = state.scope;
    const snapshotLabel = state.data.snapshots.find((snapshot) => snapshot.snapshotId === snapshotId)?.label ?? '';
    const trimmed = label.trim();
    state.busy = true;
    render();
    try {
      await client.restoreSnapshot({
        worldId: scope.worldId,
        branchId: scope.branchId,
        snapshotId,
        label: trimmed,
      });
      if (disposed || !sameScope(scope, state.scope)) return;
      state.status = {
        tone: 'good',
        text: localizeM8Text('m8.snapshots.restored', { snapshot: snapshotLabel, label: trimmed }),
      };
      state.restoreLabel = '';
      restoreLabelInput.value = '';
      await refreshCurrentScope(scope);
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.snapshots.failed', { message: describeM8Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runCreateBranch(): Promise<void> {
    if (state.data === null) return;
    const label = branchLabelInput.value;
    const fromValue = branchFromSelect.value;
    const fromSnapshotId = fromValue === 'head' ? null : fromValue;
    const availability = m8BranchCreateAvailability(
      state.data.branches,
      label,
      fromSnapshotId,
      state.data.snapshots,
      flags(),
    );
    if (!availability.enabled) return;
    const scope = state.scope;
    const trimmed = label.trim();
    state.busy = true;
    render();
    try {
      await client.createBranch({
        worldId: scope.worldId,
        branchId: scope.branchId,
        label: trimmed,
        from: fromSnapshotId === null ? 'head' : { snapshotId: fromSnapshotId },
      });
      if (disposed || !sameScope(scope, state.scope)) return;
      state.status = { tone: 'good', text: localizeM8Text('m8.branches.created', { label: trimmed }) };
      state.branchLabel = '';
      state.branchFrom = 'head';
      branchLabelInput.value = '';
      await refreshCurrentScope(scope);
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.branches.failed', { message: describeM8Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runRenameBranch(branchId: string, input: HTMLInputElement): Promise<void> {
    if (state.data === null) return;
    const label = input.value;
    const availability = m8BranchRenameAvailability(state.data.branches, branchId, label, flags());
    if (!availability.enabled) return;
    const scope = state.scope;
    const trimmed = label.trim();
    state.busy = true;
    render();
    try {
      await client.renameBranch({ worldId: scope.worldId, branchId, label: trimmed });
      if (disposed || !sameScope(scope, state.scope)) return;
      state.renameLabels[branchId] = trimmed;
      state.status = { tone: 'good', text: localizeM8Text('m8.branches.renamed', { label: trimmed }) };
      await refreshCurrentScope(scope);
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.branches.failed', { message: describeM8Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runDeleteBranch(branchId: string): Promise<void> {
    if (state.data === null) return;
    const availability = m8BranchDeleteAvailability(state.data.branches, branchId, flags());
    if (!availability.enabled) return;
    const scope = state.scope;
    const label = m8BranchLabel(state.data.branches, branchId);
    state.busy = true;
    render();
    try {
      await client.deleteBranch({ worldId: scope.worldId, branchId });
      if (disposed || !sameScope(scope, state.scope)) return;
      delete state.renameLabels[branchId];
      state.status = { tone: 'good', text: localizeM8Text('m8.branches.deleted', { label }) };
      await refreshCurrentScope(scope);
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.branches.failed', { message: describeM8Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runSwitchBranch(branchId: string): Promise<void> {
    if (state.data === null) return;
    const availability = m8BranchSwitchAvailability(state.data.branches, branchId, state.scope.branchId, flags());
    if (!availability.enabled) return;
    const previousScope = state.scope;
    const targetScope: M8Scope = { worldId: previousScope.worldId, branchId };
    const label = m8BranchLabel(state.data.branches, branchId);
    state.busy = true;
    render();
    try {
      state.lockState = await acquireLock(targetScope);
      const loaded = await client.load(targetScope.worldId, targetScope.branchId);
      if (disposed || !sameScope(previousScope, state.scope)) return;
      state.scope = targetScope;
      resetLegends();
      state.selectedCharacterId = '';
      state.snapshotLabel = '';
      state.restoreLabel = '';
      state.branchLabel = '';
      state.branchFrom = 'head';
      state.renameLabels = {};
      state.exportResult = null;
      state.status = {
        tone: 'good',
        text: localizeM8Text('m8.branches.switched', {
          label,
          month: loaded.clock.monthIndex,
          revision: loaded.revision,
        }),
      };
      await refreshViewWithState(targetScope, loaded);
    } catch (error) {
      if (!disposed && sameScope(previousScope, state.scope)) {
        state.lockState = await acquireLock(previousScope);
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.branches.failed', { message: describeM8Error(error) }),
        };
      }
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  function offerDownload(result: M8ExportResult): void {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof Blob === 'undefined') return;
    try {
      const bytes = base64ToBytes(result.base64);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], {
        type: result.encoding === 'gzip' ? 'application/gzip' : 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = el('a');
      link.href = url;
      link.download = result.fileName;
      if (typeof link.click === 'function') link.click();
      URL.revokeObjectURL(url);
    } catch {
      // The export metadata stays visible even if the browser download fails.
    }
  }

  async function runExportWorld(): Promise<void> {
    if (state.data === null) return;
    const availability = m8ExportAvailability(state.data.state, flags());
    if (!availability.enabled) return;
    const scope = state.scope;
    state.busy = true;
    render();
    try {
      const result = await client.exportPortable(scope.worldId, scope.branchId);
      if (disposed || !sameScope(scope, state.scope)) return;
      state.exportResult = result;
      offerDownload(result);
      state.status = {
        tone: 'good',
        text: localizeM8Text('m8.share.exported', { bytes: result.byteLength }),
      };
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM8Text('m8.share.exportFailed', { message: describeM8Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runImportFile(file: { arrayBuffer(): Promise<ArrayBuffer> }): Promise<void> {
    if (state.data === null) return;
    const availability = m8ImportAvailability(flags());
    if (!availability.enabled) return;
    const scope = state.scope;
    state.busy = true;
    render();
    try {
      const base64 = await m8FileToBase64(file);
      const imported = await client.importPortable(base64);
      if (disposed) return;
      const nextScope: M8Scope = { worldId: imported.worldId, branchId: 'main' };
      state.lockState = await acquireLock(nextScope);
      if (disposed) return;
      if (!sameScope(scope, state.scope) && state.scope.branchId !== scope.branchId) return;
      state.scope = nextScope;
      resetLegends();
      state.selectedCharacterId = '';
      state.snapshotLabel = '';
      state.restoreLabel = '';
      state.branchLabel = '';
      state.branchFrom = 'head';
      state.renameLabels = {};
      state.exportResult = null;
      state.status = {
        tone: 'good',
        text: localizeM8Text('m8.share.imported', {
          month: imported.clock.monthIndex,
          revision: imported.revision,
        }),
      };
      options.onWorldActivated?.(imported.worldId);
      await refreshViewWithState(nextScope, imported);
      await loadStoredList();
    } catch (error) {
      if (!disposed && sameScope(scope, state.scope)) {
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.share.importFailed', { message: describeM8Error(error) }),
        };
      }
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function openLegendsKind(kind: M8LegendsKind): Promise<void> {
    const scope = state.scope;
    state.legendsOpened = true;
    state.legendsKind = kind;
    state.legendsEntry = null;
    try {
      const page = await m8FetchLegendsList(client, kind, 0);
      if (disposed || !sameScope(scope, state.scope)) return;
      state.legendsList = page;
    } catch (error) {
      if (!disposed && sameScope(scope, state.scope)) {
        state.legendsList = null;
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.legends.loadFailed', { message: describeM8Error(error) }),
        };
      }
    }
    if (!disposed) render();
  }

  async function openLegendsPage(page: number): Promise<void> {
    const scope = state.scope;
    const kind = state.legendsKind;
    try {
      const result = await m8FetchLegendsList(client, kind, page);
      if (disposed || !sameScope(scope, state.scope) || state.legendsKind !== kind) return;
      state.legendsList = result;
    } catch (error) {
      if (!disposed && sameScope(scope, state.scope)) {
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.legends.loadFailed', { message: describeM8Error(error) }),
        };
      }
    }
    if (!disposed) render();
  }

  async function openLegendsEntry(entryId: string): Promise<void> {
    const scope = state.scope;
    try {
      const detail = await m8FetchLegendsEntry(client, entryId);
      if (disposed || !sameScope(scope, state.scope)) return;
      state.legendsEntry = detail;
      state.legendsEntryTitles[detail.entry.entryId] = {
        title: localizeM8LegendsKey(detail.entry.titleKey),
        subtitle: localizeM8LegendsKey(detail.entry.subtitleKey),
      };
    } catch (error) {
      if (!disposed && sameScope(scope, state.scope)) {
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.legends.loadFailed', { message: describeM8Error(error) }),
        };
      }
    }
    if (!disposed) render();
  }

  /* ----------------------------------------------------------------------- */
  /* Event wiring                                                            */
  /* ----------------------------------------------------------------------- */

  createWorldButton.addEventListener('click', () => void runCreateWorld());
  cancelCreateButton.addEventListener('click', () => runCancelCreate());
  storedRefreshButton.addEventListener('click', () => void loadStoredList());
  selectConfirmButton.addEventListener('click', () => void runSelectCharacter());
  advanceButton.addEventListener('click', () => void runAdvance());
  cancelAdvanceButton.addEventListener('click', () => runCancelAdvance());
  snapshotCreateButton.addEventListener('click', () => void runCreateSnapshot());
  branchCreateButton.addEventListener('click', () => void runCreateBranch());
  prevPageButton.addEventListener('click', () => {
    const list = state.legendsList;
    if (list === null || !paginationAvailability('prev', list).enabled) return;
    void openLegendsPage(list.page - 1);
  });
  nextPageButton.addEventListener('click', () => {
    const list = state.legendsList;
    if (list === null || !paginationAvailability('next', list).enabled) return;
    void openLegendsPage(list.page + 1);
  });
  exportButton.addEventListener('click', () => void runExportWorld());
  importButton.addEventListener('click', () => {
    if (!m8ImportAvailability(flags()).enabled) return;
    importFileInput.click();
  });
  importFileInput.addEventListener('change', () => {
    const file = importFileInput.files?.[0] ?? null;
    if (file === null) return;
    void (async () => {
      try {
        await runImportFile(file);
      } finally {
        importFileInput.value = '';
      }
    })();
  });

  /* ----------------------------------------------------------------------- */
  /* Renderers                                                               */
  /* ----------------------------------------------------------------------- */

  function renderStoredList(): void {
    if (state.storedWorlds.length === 0) {
      storedList.replaceChildren(makeText('p', 'm8.entry.storedEmpty', undefined, 'm8-stored-empty'));
      return;
    }
    const rows = state.storedWorlds.map((item) => {
      const row = el('div');
      row.className = 'm6-block';
      row.dataset.testid = 'm8-stored-row';
      row.dataset.worldId = item.worldId;
      row.dataset.branchId = item.branchId;
      row.append(textEl('p', localizeM8Text('m8.entry.storedRow', {
        month: item.monthIndex,
        revision: item.revision,
        branch: item.branchId === 'main'
          ? localizeM8Text('m8.branches.mainLabel')
          : localizeM8Text('m8.entry.storedDerivedBranch'),
      })));
      const openButton = rawButton(localizeM8Text('m8.entry.storedOpen'), 'm8-stored-open');
      openButton.dataset.worldId = item.worldId;
      openButton.dataset.branchId = item.branchId;
      openButton.addEventListener('click', () => void openStoredWorld(item.worldId, item.branchId));
      row.append(openButton);
      return row;
    });
    storedList.replaceChildren(...rows);
  }

  function renderRecentEvents(worldState: M8WorldState): void {
    const events = [...worldState.events]
      .sort((left, right) => right.sequence - left.sequence)
      .slice(0, 10);
    if (events.length === 0) {
      recentEvents.replaceChildren(makeText('p', 'm8.recentEvents.empty', undefined, 'm8-recent-events-empty'));
      return;
    }
    recentEvents.replaceChildren(...events.map((event) => textEl(
      'p',
      localizeM8Text('m8.events.line', {
        sequence: event.sequence,
        month: event.monthIndex,
        type: localizeM8EventType(event.type),
      }),
      'm8-recent-event',
    )));
  }

  function renderSnapshots(snapshots: readonly M8SnapshotSummary[]): void {
    if (snapshots.length === 0) {
      snapshotsList.replaceChildren(makeText('p', 'm8.snapshots.empty', undefined, 'm8-snapshots-empty'));
      return;
    }
    const rows = snapshots.map((snapshot) => {
      const row = el('div');
      row.className = 'm6-block';
      row.dataset.testid = 'm8-snapshot-row';
      row.dataset.snapshotId = snapshot.snapshotId;
      row.append(textEl('p', localizeM8Text('m8.snapshots.row', {
        label: snapshot.label,
        month: snapshot.monthIndex,
        revision: snapshot.revision,
        createdAt: m8FormatTimestamp(snapshot.createdAtEpochMs),
      })));
      const restoreButton = makeButton('m8.snapshots.restore', 'm8-snapshot-restore');
      restoreButton.dataset.snapshotId = snapshot.snapshotId;
      const restoreReasonId = domId('m8-snapshot-restore-reason', snapshot.snapshotId);
      const restoreReason = el('p');
      restoreReason.className = 'action-reason m6-reason';
      restoreReason.dataset.testid = 'm8-snapshot-restore-reason';
      restoreReason.dataset.snapshotId = snapshot.snapshotId;
      restoreReason.setAttribute('id', restoreReasonId);
      restoreButton.setAttribute('aria-describedby', restoreReasonId);
      restoreButton.addEventListener('click', () => void runRestoreSnapshot(snapshot.snapshotId));
      const deleteButton = makeButton('m8.snapshots.delete', 'm8-snapshot-delete');
      deleteButton.dataset.snapshotId = snapshot.snapshotId;
      const deleteReasonId = domId('m8-snapshot-delete-reason', snapshot.snapshotId);
      const deleteReason = el('p');
      deleteReason.className = 'action-reason m6-reason';
      deleteReason.dataset.testid = 'm8-snapshot-delete-reason';
      deleteReason.dataset.snapshotId = snapshot.snapshotId;
      deleteReason.setAttribute('id', deleteReasonId);
      deleteButton.setAttribute('aria-describedby', deleteReasonId);
      deleteButton.addEventListener('click', () => void runDeleteSnapshot(snapshot.snapshotId));
      row.append(restoreButton, restoreReason, deleteButton, deleteReason);
      rowUpdaters.push(() => {
        const current = flags();
        const restoreAvailability = m8SnapshotRestoreAvailability(
          state.data?.branches ?? [],
          state.data?.snapshots ?? [],
          snapshot.snapshotId,
          restoreLabelInput.value,
          current,
        );
        restoreButton.disabled = !restoreAvailability.enabled;
        restoreReason.textContent = restoreAvailability.enabled ? '' : restoreAvailability.reason;
        const deleteAvailability = m8SnapshotDeleteAvailability(
          state.data?.snapshots ?? [],
          snapshot.snapshotId,
          current,
        );
        deleteButton.disabled = !deleteAvailability.enabled;
        deleteReason.textContent = deleteAvailability.enabled ? '' : deleteAvailability.reason;
      });
      return row;
    });
    snapshotsList.replaceChildren(...rows);
  }

  function renderBranches(branches: readonly M8BranchListItem[]): void {
    const rows = branches.map((branch) => {
      const row = el('div');
      row.className = 'm6-block';
      row.dataset.testid = 'm8-branch-row';
      row.dataset.branchId = branch.branchId;
      const sourceLabel = branch.parentBranchId === null
        ? localizeM8Text('m8.branches.sourceNone')
        : localizeM8Text('m8.branches.sourceLabel', { label: m8BranchLabel(branches, branch.parentBranchId) });
      const forkMonth = branch.forkMonthIndex === null ? localizeM8Text('m8.text.none') : String(branch.forkMonthIndex);
      const currentMonth = branch.monthIndex === null ? localizeM8Text('m8.text.none') : String(branch.monthIndex);
      const revision = branch.revision === null ? localizeM8Text('m8.text.none') : String(branch.revision);
      row.append(textEl('p', localizeM8Text('m8.branches.row', {
        label: branch.label,
        source: sourceLabel,
        month: forkMonth,
        currentMonth,
        revision,
      }), 'm8-branch-info'));
      if (branch.compatibility !== 'current') {
        row.append(textEl('p', localizeM8Text(
          branch.compatibility === 'corrupt' ? 'm8.branches.compat.corrupt' : 'm8.branches.compat.missing',
          { status: branch.compatibility },
        ), 'm8-branch-compat'));
      }
      const switchButton = makeButton('m8.branches.switch', 'm8-branch-switch');
      switchButton.dataset.branchId = branch.branchId;
      const switchReasonId = domId('m8-branch-switch-reason', branch.branchId);
      const switchReason = el('p');
      switchReason.className = 'action-reason m6-reason';
      switchReason.dataset.testid = 'm8-branch-switch-reason';
      switchReason.dataset.branchId = branch.branchId;
      switchReason.setAttribute('id', switchReasonId);
      switchButton.setAttribute('aria-describedby', switchReasonId);
      switchButton.addEventListener('click', () => void runSwitchBranch(branch.branchId));

      const renameInput = el('input');
      renameInput.type = 'text';
      renameInput.autocomplete = 'off';
      renameInput.dataset.testid = 'm8-branch-rename-input';
      renameInput.dataset.branchId = branch.branchId;
      renameInput.value = state.renameLabels[branch.branchId] ?? branch.label;
      renameInput.addEventListener('input', () => {
        state.renameLabels[branch.branchId] = renameInput.value;
        refreshActionStates();
      });
      const renameButton = makeButton('m8.branches.rename', 'm8-branch-rename');
      renameButton.dataset.branchId = branch.branchId;
      const renameReasonId = domId('m8-branch-rename-reason', branch.branchId);
      const renameReason = el('p');
      renameReason.className = 'action-reason m6-reason';
      renameReason.dataset.testid = 'm8-branch-rename-reason';
      renameReason.dataset.branchId = branch.branchId;
      renameReason.setAttribute('id', renameReasonId);
      renameButton.setAttribute('aria-describedby', renameReasonId);
      renameButton.addEventListener('click', () => void runRenameBranch(branch.branchId, renameInput));

      const deleteButton = makeButton('m8.branches.remove', 'm8-branch-delete');
      deleteButton.dataset.branchId = branch.branchId;
      const deleteReasonId = domId('m8-branch-delete-reason', branch.branchId);
      const deleteReason = el('p');
      deleteReason.className = 'action-reason m6-reason';
      deleteReason.dataset.testid = 'm8-branch-delete-reason';
      deleteReason.dataset.branchId = branch.branchId;
      deleteReason.setAttribute('id', deleteReasonId);
      deleteButton.setAttribute('aria-describedby', deleteReasonId);
      deleteButton.addEventListener('click', () => void runDeleteBranch(branch.branchId));

      row.append(
        switchButton, switchReason,
        field('m8.branches.renameLabelLabel', renameInput), renameButton, renameReason,
        deleteButton, deleteReason,
      );
      rowUpdaters.push(() => {
        const current = flags();
        const list = state.data?.branches ?? [];
        const switchAvailability = m8BranchSwitchAvailability(list, branch.branchId, state.scope.branchId, current);
        switchButton.disabled = !switchAvailability.enabled;
        switchReason.textContent = switchAvailability.enabled ? '' : switchAvailability.reason;
        const renameAvailability = m8BranchRenameAvailability(list, branch.branchId, renameInput.value, current);
        renameButton.disabled = !renameAvailability.enabled;
        renameReason.textContent = renameAvailability.enabled ? '' : renameAvailability.reason;
        const deleteAvailability = m8BranchDeleteAvailability(list, branch.branchId, current);
        deleteButton.disabled = !deleteAvailability.enabled;
        deleteReason.textContent = deleteAvailability.enabled ? '' : deleteAvailability.reason;
      });
      return row;
    });
    branchesList.replaceChildren(...rows);
  }

  function renderLegends(overview: M8ViewData['legendsOverview']): void {
    if (overview?.historyGap !== null && overview?.historyGap !== undefined) {
      historyGap.hidden = false;
      historyGap.textContent = `${localizeM8Text('m8.legends.historyGap')} ${
        localizeM8Text('m8.legends.historyGapDetail', {
          floor: overview.historyGap.floorSequence,
          legacy: overview.historyGap.legacyEventsUnavailable,
        })}`;
    } else {
      historyGap.hidden = true;
      historyGap.textContent = '';
    }
    overviewRange.textContent = overview === null
      ? ''
      : localizeM8Text('m8.legends.overviewRange', {
        oldest: overview.oldestMonthIndex ?? localizeM8Text('m8.legends.rangeNone'),
        newest: overview.newestMonthIndex ?? localizeM8Text('m8.legends.rangeNone'),
        head: overview.headSequence,
      });
    if (overview === null) {
      overviewList.replaceChildren();
    } else {
      overviewList.replaceChildren(...M8_LEGENDS_KINDS.map((kind) => {
        const summary = overview.kinds.find((entry) => entry.kind === kind);
        const row = el('div');
        row.className = 'm6-block';
        row.dataset.testid = 'm8-legends-kind-row';
        const button = rawButton(localizeM8Text('m8.legends.kindCount', {
          label: localizeM8LegendsKind(kind),
          count: summary?.count ?? 0,
        }), 'm8-legends-kind');
        button.dataset.kind = kind;
        button.addEventListener('click', () => void openLegendsKind(kind));
        row.append(button);
        if (summary?.truncated === true) {
          row.append(makeText('span', 'm8.legends.truncated', undefined, 'm8-legends-kind-truncated'));
        }
        return row;
      }));
    }

    const list = state.legendsList;
    if (list === null) {
      listPageText.textContent = '';
      legendsList.replaceChildren();
      legendsEmpty.hidden = true;
      legendsEmpty.textContent = '';
    } else if (list.totalPages === 0 || list.entries.length === 0) {
      listPageText.textContent = localizeM8Text('m8.legends.pageLabel', {
        page: Math.max(list.page, 0),
        pages: list.totalPages,
        total: list.totalEntries,
      });
      legendsList.replaceChildren();
      legendsEmpty.hidden = false;
      legendsEmpty.textContent = localizeM8Text('m8.legends.pageEmpty');
    } else {
      listPageText.textContent = localizeM8Text('m8.legends.pageLabel', {
        page: list.page + 1,
        pages: list.totalPages,
        total: list.totalEntries,
      });
      legendsEmpty.hidden = true;
      legendsEmpty.textContent = '';
      legendsList.replaceChildren(...list.entries.map((entry) => {
        const row = el('div');
        row.className = 'm6-block';
        row.dataset.testid = 'm8-legends-entry-row';
        const button = rawButton(localizeM8Text('m8.legends.entryRow', {
          title: localizeM8LegendsKey(entry.titleKey),
          subtitle: localizeM8LegendsKey(entry.subtitleKey),
          month: entry.firstMonthIndex,
          count: entry.eventCount,
        }), 'm8-legends-entry');
        button.dataset.entryId = entry.entryId;
        button.addEventListener('click', () => void openLegendsEntry(entry.entryId));
        row.append(button);
        return row;
      }));
    }

    const detail = state.legendsEntry;
    if (detail === null) {
      legendsDetail.replaceChildren(makeText('p', 'm8.legends.detailEmpty', undefined, 'm8-legends-detail-empty'));
      return;
    }
    const entry = detail.entry;
    const parts: HTMLElement[] = [];
    parts.push(
      textEl('strong', localizeM8LegendsKey(entry.titleKey), 'm8-legends-detail-title'),
      textEl('p', localizeM8LegendsKey(entry.subtitleKey), 'm8-legends-detail-subtitle'),
      textEl('p', localizeM8Text('m8.legends.detailMeta', {
        month: entry.firstMonthIndex,
        count: entry.eventCount,
      }), 'm8-legends-detail-meta'),
      textEl('p', localizeM8Text('m8.legends.detailTimelineHeading')),
    );
    const timeline = el('div');
    timeline.dataset.testid = 'm8-legends-timeline';
    if (detail.eventRefs.length === 0) {
      timeline.append(textEl('p', localizeM8Text('m8.legends.detailTimelineEmpty'), 'm8-legends-timeline-empty'));
    } else {
      for (const ref of detail.eventRefs) {
        const row = el('div');
        row.className = 'm6-block';
        row.dataset.testid = 'm8-legends-timeline-row';
        row.append(textEl('p', localizeM8Text('m8.legends.timelineRow', {
          month: ref.monthIndex,
          sequence: ref.sequence,
          type: localizeM8LegendsKey(ref.typeKey),
        })));
        if (ref.entryId !== null) {
          const target = ref.entryId;
          const link = rawButton(localizeM8Text('m8.legends.timelineOpen'), 'm8-legends-timeline-link');
          link.dataset.entryId = target;
          link.addEventListener('click', () => void openLegendsEntry(target));
          row.append(link);
        }
        timeline.append(row);
      }
    }
    if (detail.truncated) {
      timeline.append(textEl('p', localizeM8Text('m8.legends.detailTimelineTruncated'), 'm8-legends-timeline-truncated'));
    }
    parts.push(timeline, textEl('p', localizeM8Text('m8.legends.relatedHeading')));
    const related = el('div');
    related.dataset.testid = 'm8-legends-related';
    if (entry.relatedEntryIds.length === 0) {
      related.append(textEl('p', localizeM8Text('m8.legends.relatedEmpty'), 'm8-legends-related-empty'));
    } else {
      for (const relatedId of entry.relatedEntryIds) {
        const ref = detail.eventRefs.find((candidate) => candidate.entryId === relatedId);
        const cached = state.legendsEntryTitles[relatedId];
        const label = cached?.title
          ?? (ref === undefined ? localizeM8Text('m8.legends.relatedEntry') : localizeM8LegendsKey(ref.typeKey));
        const link = rawButton(label, 'm8-legends-related-link');
        link.dataset.entryId = relatedId;
        link.addEventListener('click', () => void openLegendsEntry(relatedId));
        related.append(link);
      }
    }
    parts.push(related);
    legendsDetail.replaceChildren(...parts);
  }

  function refreshActionStates(): void {
    const current = flags();
    const worldState = state.data?.state ?? null;
    const branches = state.data?.branches ?? [];
    const snapshots = state.data?.snapshots ?? [];

    const advanceAvailability = m8AdvanceAvailability(
      worldState,
      Number(advanceMonthsSelect.value) || M8_ADVANCE_MONTH_OPTIONS[0],
      current,
    );
    advanceButton.disabled = !advanceAvailability.enabled;
    advanceReason.textContent = advanceAvailability.enabled ? '' : advanceAvailability.reason;
    cancelAdvanceButton.disabled = state.activeAdvanceId === null;
    cancelAdvanceReason.textContent = state.activeAdvanceId === null
      ? localizeM8Text('m8.reason.cancelNotRunning')
      : '';

    const createAvailability = m8HistoricalStartAvailability(
      newSeedInput.value,
      m8HistoricalStartMonthsFromValue(histStartSelect.value),
      current,
    );
    createWorldButton.disabled = !createAvailability.enabled;
    createWorldReason.textContent = createAvailability.enabled ? '' : createAvailability.reason;
    const cancelCreateAvailability = m8CreateCancelAvailability(state.creating);
    cancelCreateButton.disabled = !cancelCreateAvailability.enabled;
    cancelCreateReason.textContent = cancelCreateAvailability.enabled ? '' : cancelCreateAvailability.reason;

    const candidateAvailability = m8SelectStartCharacterAvailability(
      worldState,
      candidateSelect.value,
      isMainBranch(),
      current,
    );
    selectConfirmButton.disabled = !candidateAvailability.enabled;
    selectReason.textContent = candidateAvailability.enabled ? '' : candidateAvailability.reason;

    const snapshotAvailability = m8SnapshotCreateAvailability(snapshots, snapshotLabelInput.value, current);
    snapshotCreateButton.disabled = !snapshotAvailability.enabled;
    snapshotCreateReason.textContent = snapshotAvailability.enabled ? '' : snapshotAvailability.reason;

    const fromValue = branchFromSelect.value;
    const branchAvailability = m8BranchCreateAvailability(
      branches,
      branchLabelInput.value,
      fromValue === 'head' ? null : fromValue,
      snapshots,
      current,
    );
    branchCreateButton.disabled = !branchAvailability.enabled;
    branchCreateReason.textContent = branchAvailability.enabled ? '' : branchAvailability.reason;

    const prevAvailability = paginationAvailability('prev', state.legendsList);
    prevPageButton.disabled = !prevAvailability.enabled;
    prevPageReason.textContent = prevAvailability.enabled ? '' : prevAvailability.reason;
    const nextAvailability = paginationAvailability('next', state.legendsList);
    nextPageButton.disabled = !nextAvailability.enabled;
    nextPageReason.textContent = nextAvailability.enabled ? '' : nextAvailability.reason;

    const exportAvailability = m8ExportAvailability(worldState, current);
    exportButton.disabled = !exportAvailability.enabled;
    exportReason.textContent = exportAvailability.enabled ? '' : exportAvailability.reason;
    const importAvailability = m8ImportAvailability(current);
    importButton.disabled = !importAvailability.enabled;
    importReason.textContent = importAvailability.enabled ? '' : importAvailability.reason;

    for (const update of rowUpdaters) update();
  }

  function render(): void {
    statusElement.textContent = state.status.text;
    statusElement.dataset.tone = state.status.tone;

    let lockKey: M8UiTextKey;
    let lockDisplay: WorldLockState;
    if (state.lockState === 'owned') {
      lockKey = 'm8.lock.stateOwned';
      lockDisplay = 'owned';
    } else if (state.lockState === 'unavailable') {
      lockKey = 'm8.lock.stateUnavailable';
      lockDisplay = 'unavailable';
    } else if (state.lockState === 'locked') {
      lockKey = 'm8.lock.stateLocked';
      lockDisplay = 'locked';
    } else {
      lockKey = 'm8.lock.statePending';
      lockDisplay = 'locked';
    }
    lockStateElement.dataset.lock = lockDisplay;
    lockStateElement.textContent = localizeM8Text(lockKey);

    advanceProgress.textContent = state.advanceProgressText;
    createProgress.textContent = state.createProgressText;
    exportResult.textContent = state.exportResult === null
      ? ''
      : localizeM8Text('m8.share.exportResult', {
        fileName: state.exportResult.fileName,
        bytes: state.exportResult.byteLength,
        encoding: state.exportResult.encoding === 'gzip'
          ? localizeM8Text('m8.share.encoding.gzip')
          : localizeM8Text('m8.share.encoding.none'),
        sha256: state.exportResult.sha256,
      });

    rowUpdaters = [];
    renderStoredList();

    const data = state.data;
    if (data === null) {
      worldSummary.textContent = localizeM8Text('m8.status.loading');
      worldControlled.textContent = localizeM8Text('m8.world.controlled', { name: localizeM8Text('m8.text.none') });
      worldBranch.textContent = localizeM8Text('m8.world.branch', { branch: localizeM8Text('m8.branches.unknown') });
      worldHash.textContent = localizeM8Text('m8.world.hash', { hash: localizeM8Text('m8.text.none') });
      selectCurrent.textContent = localizeM8Text('m8.select.current', { name: localizeM8Text('m8.text.none') });
      replaceSelectOptions(candidateSelect, [{ value: '', label: localizeM8Text('m8.select.candidateNone') }], '');
      storageEstimate.textContent = localizeM8Text('m8.storage.estimateUnavailable');
      snapshotsList.replaceChildren();
      branchesList.replaceChildren();
      replaceSelectOptions(branchFromSelect, [{ value: 'head', label: localizeM8Text('m8.branches.fromHead') }], 'head');
      recentEvents.replaceChildren();
      renderLegends(null);
      refreshActionStates();
      return;
    }

    const worldState = data.state;
    worldSummary.textContent = localizeM8Text('m8.world.summary', {
      month: worldState.clock.monthIndex,
      revision: worldState.revision,
    });
    worldControlled.textContent = localizeM8Text('m8.world.controlled', {
      name: m8CharacterDisplayName(worldState, worldState.politics.controlledCharacterId),
    });
    worldBranch.textContent = localizeM8Text('m8.world.branch', {
      branch: m8BranchLabel(data.branches, state.scope.branchId),
    });
    worldHash.textContent = localizeM8Text('m8.world.hash', { hash: hashM8WorldState(worldState) });

    selectCurrent.textContent = localizeM8Text('m8.select.current', {
      name: m8CharacterDisplayName(worldState, worldState.politics.controlledCharacterId),
    });
    const candidates = m8CharacterOptions(worldState);
    replaceSelectOptions(
      candidateSelect,
      candidates.length === 0
        ? [{ value: '', label: localizeM8Text('m8.select.candidateNone') }]
        : candidates,
      state.selectedCharacterId,
    );

    storageEstimate.textContent = data.storageEstimate === null
      ? localizeM8Text('m8.storage.estimateUnavailable')
      : localizeM8Text('m8.storage.estimate', {
        usage: data.storageEstimate.usage,
        quota: data.storageEstimate.quota,
      });

    renderSnapshots(data.snapshots);
    replaceSelectOptions(
      branchFromSelect,
      [
        { value: 'head', label: localizeM8Text('m8.branches.fromHead') },
        ...data.snapshots.map((snapshot) => ({
          value: snapshot.snapshotId,
          label: localizeM8Text('m8.branches.fromSnapshot', { label: snapshot.label }),
        })),
      ],
      state.branchFrom,
    );
    renderBranches(data.branches);
    renderLegends(data.legendsOverview);
    renderRecentEvents(worldState);
    refreshActionStates();
  }

  /* ----------------------------------------------------------------------- */
  /* Boot                                                                    */
  /* ----------------------------------------------------------------------- */

  render();

  if (worldLock !== undefined) {
    void acquireLock(initialScope).then((lockState) => {
      if (disposed) {
        if (lockState === 'owned') worldLock.release();
        return;
      }
      if (sameScope(initialScope, state.scope)) {
        state.lockState = lockState;
        render();
      }
    }, () => {
      if (!disposed && sameScope(initialScope, state.scope)) {
        state.lockState = 'unavailable';
        render();
      }
    });
  }

  void (async () => {
    try {
      await loadStoredList();
      const branches = await client.listBranches(initialScope.worldId);
      const snapshots = await client.listSnapshots({
        worldId: initialScope.worldId,
        branchId: initialScope.branchId,
      });
      const legendsOverview = await m8FetchLegendsOverview(client);
      const storageEstimate = await m8ReadStorageEstimate();
      if (disposed || !sameScope(initialScope, state.scope)) return;
      state.data = {
        state: initialState,
        branches,
        snapshots,
        legendsOverview,
        storageEstimate,
      };
      normalizeSelections();
      state.status = { tone: 'good', text: localizeM8Text('m8.status.ready') };
    } catch (error) {
      if (!disposed) {
        state.status = {
          tone: 'bad',
          text: localizeM8Text('m8.status.loadFailed', { message: describeM8Error(error) }),
        };
      }
    }
    if (!disposed) render();
  })();

  return () => {
    disposed = true;
    worldLock?.release();
  };
}
