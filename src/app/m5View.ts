import {
  M4_COMBAT_ACTION_IDS,
  M4_MAX_TEAM_SIZE,
  type M4CombatOrderCondition,
} from '../simulation/core/m4Commands';
import {
  M5_LIFESPAN_SCALE_BP_MAX,
  M5_LIFESPAN_SCALE_BP_MIN,
  M5_PROVINCE_IDS,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../simulation/core/m5Types';
import type { M5SaveOutcome, M5WorldListItem } from '../persistence/m5Store';
import type { WorldLockPort, WorldLockState } from '../persistence/worldLock';
import type {
  M5AdvanceCommand,
  M5AdvanceProgress,
  M5ArchiveHistoryFilters,
  M5ArchiveHistoryPage,
  M5CharacterBiography,
  M5CharacterInspector,
  M5CharacterRoster,
  M5CharacterRosterEntry,
  M5ClanView,
  M5WorldSummary,
} from '../workers/m5Protocol';
import type { M5CommandResult } from '../simulation/core/m5Commands';
import {
  M5_ADVANCE_MONTH_OPTIONS,
  M5_CONTROLLER_EVENT_TYPES,
  M5_STANDARD_LIFESPAN_SCALE_BP,
  buildM5AcceptContractCommand,
  buildM5AdvanceCommand,
  buildM5AvoidConflictCommand,
  buildM5CombatCommand,
  buildM5FreeTravelCommand,
  buildM5SandboxCommand,
  buildM5TeachingCommand,
  buildM5TrainingCommand,
  m5ActionGate,
  m5AdvanceAvailability,
  m5AgeText,
  m5AvoidAvailability,
  m5AvoidCandidates,
  m5BloodlineName,
  m5CharacterName,
  m5CharacterNameById,
  m5ClanDisplayName,
  m5ClanLeaderName,
  m5ClanName,
  m5CommandId,
  m5ContractAcceptAvailability,
  m5ContractLine,
  m5ContractObjectiveLabel,
  m5ContractOptionLabel,
  m5ContractsFromEvents,
  m5DeathCauseLabel,
  m5DescribeEvent,
  m5ErrorMessage,
  m5EventLine,
  m5EventTypeLabel,
  m5FightAvailability,
  m5FightCandidates,
  m5GoalLine,
  m5LeadershipEvents,
  m5LeadershipLine,
  m5PauseReasonLabel,
  m5ProvinceOverview,
  m5RelevantEvents,
  m5ResumeAvailability,
  m5SandboxAvailability,
  m5SandboxEvents,
  m5SandboxChangeSummary,
  m5SkillName,
  m5StatusLabel,
  m5TeachAvailability,
  m5TeachCandidates,
  m5TrainingAvailability,
  m5TravelAvailability,
  m5OfficeNames,
  m5ProfessionName,
  m5InteractionGated,
  m5LockAvailability,
  type M5Availability,
  type M5ClientPort,
  type M5EventNaming,
  type M5LockPhase,
  type M5PausedAdvance,
} from './m5App';
import {
  M5_HISTORY_BIO_EVENT_LIMIT,
  M5_HISTORY_BIO_RECENT_DISPLAY_LIMIT,
  M5_HISTORY_BIOGRAPHY_EVENT_TYPES,
  M5_HISTORY_EVENT_TYPES,
  M5_HISTORY_PAGE_SIZE,
  m5BiographyCategoryCounts,
  m5BiographyCategoryEvents,
  m5EmptyHistoryFilters,
  m5EventCharacterParticipantIds,
  m5HistoryDisplayPageCount,
  m5HistoryNewestFirst,
  m5HistoryPageIndexForDisplay,
  m5ParseHistoryFilters,
  type M5HistoryBiographyCategory,
  type M5HistoryFiltersState,
} from './m5History';
import {
  localizeContentKey,
  localizeEventType,
  localizeInjury,
  localizeM5Text,
  localizeProvinceId,
  localizeRejection,
  type M5UiTextKey,
} from './localization';

type Tone = 'idle' | 'good' | 'bad' | 'warn';

interface StatusState {
  tone: Tone;
  text: string;
}

interface FightState {
  allyIds: string[];
  opponentIds: string[];
  mode: 'sparring' | 'hostile';
  objective: 'defeat' | 'escape' | 'capture' | 'protect';
  targetId: string;
  conditionKind: 'always' | 'energy_below' | 'vitality_below' | 'ally_incapacitated' | 'target_exposed' | 'exit_open';
  threshold: string;
  actionId: (typeof M4_COMBAT_ACTION_IDS)[number];
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  return document.createElement(tag);
}

function persistM5WorldId(worldId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('shinobi:m5-world', worldId);
  } catch {
    /* Storage can be unavailable in restricted browser modes. */
  }
}

function setText(element: HTMLElement, key: M5UiTextKey, params?: Readonly<Record<string, string | number>>): void {
  element.textContent = localizeM5Text(key, params);
}

function makeText(tag: 'p' | 'span' | 'li' | 'h1' | 'h2' | 'h3' | 'h4', key: M5UiTextKey, params?: Readonly<Record<string, string | number>>, testId?: string): HTMLElement {
  const element = el(tag);
  setText(element, key, params);
  if (testId !== undefined) element.dataset.testid = testId;
  return element;
}

function makeButton(key: M5UiTextKey, testId: string, params?: Readonly<Record<string, string | number>>): HTMLButtonElement {
  const button = el('button');
  button.type = 'button';
  button.dataset.testid = testId;
  setText(button, key, params);
  return button;
}

interface OptionSpec {
  readonly value: string;
  readonly label: string;
  readonly selected?: boolean;
}

interface MultiCheckboxField {
  readonly field: HTMLDivElement;
  setOptions(options: readonly OptionSpec[]): void;
  values(): string[];
  setDisabled(disabled: boolean): void;
}

function makeMultiCheckboxField(
  labelKey: M5UiTextKey,
  testId: string,
  onChange: () => void,
): MultiCheckboxField {
  const field = el('div');
  field.className = 'm5-field';
  field.append(makeText('span', labelKey));
  const container = el('div');
  container.className = 'm5-check-list';
  container.dataset.testid = testId;
  field.append(container);
  const inputs: HTMLInputElement[] = [];
  return {
    field,
    setOptions(options) {
      container.replaceChildren();
      inputs.length = 0;
      for (const spec of options) {
        const row = el('label');
        row.className = 'm5-check-option';
        const input = el('input');
        input.type = 'checkbox';
        input.value = spec.value;
        input.checked = spec.selected === true;
        input.addEventListener('change', onChange);
        const text = el('span');
        text.textContent = spec.label;
        row.append(input, text);
        container.append(row);
        inputs.push(input);
      }
    },
    values() {
      return inputs.filter((input) => input.checked).map((input) => input.value);
    },
    setDisabled(disabled) {
      for (const input of inputs) input.disabled = disabled;
    },
  };
}

function setOptions(select: HTMLSelectElement, options: readonly OptionSpec[]): void {
  select.replaceChildren();
  for (const spec of options) {
    const option = el('option');
    option.value = spec.value;
    option.textContent = spec.label;
    if (spec.selected === true) option.selected = true;
    select.append(option);
  }
  if (!select.multiple) {
    const selected = options.find((spec) => spec.selected === true);
    if (selected !== undefined) select.value = selected.value;
    else if (options.length === 0) select.value = '';
  }
}

const FIGHT_CONDITION_LABELS: Readonly<Record<FightState['conditionKind'], M5UiTextKey>> = {
  always: 'm5.actions.conditionAlways',
  energy_below: 'm5.actions.conditionEnergy',
  vitality_below: 'm5.actions.conditionVitality',
  ally_incapacitated: 'm5.actions.conditionAllyIncapacitated',
  target_exposed: 'm5.actions.conditionTargetExposed',
  exit_open: 'm5.actions.conditionExitOpen',
};

const FIGHT_ACTION_LABELS: Readonly<Record<FightState['actionId'], M5UiTextKey>> = {
  advance: 'm5.actions.actionAdvance',
  assist: 'm5.actions.actionAssist',
  feint: 'm5.actions.actionFeint',
  finish: 'm5.actions.actionFinish',
  guard: 'm5.actions.actionGuard',
  restrain: 'm5.actions.actionRestrain',
  retreat: 'm5.actions.actionRetreat',
  strike: 'm5.actions.actionStrike',
};

const OBJECTIVE_LABELS: Readonly<Record<FightState['objective'], M5UiTextKey>> = {
  defeat: 'm5.actions.objectiveDefeat',
  escape: 'm5.actions.objectiveEscape',
  capture: 'm5.actions.objectiveCapture',
  protect: 'm5.actions.objectiveProtect',
};

const CONTRACT_EVENT_TYPES = [
  'contract_created', 'contract_accepted', 'contract_completed',
  'contract_failed', 'contract_cancelled',
] as const;

interface HistoryViewState {
  filters: M5HistoryFiltersState;
  opened: boolean;
  loading: boolean;
  status: StatusState;
  page: M5ArchiveHistoryPage | null;
  displayPage: number;
  pageCount: number;
  bioCharacterId: string;
  bioLoading: boolean;
  bioStatus: StatusState;
  biography: M5CharacterBiography | null;
  biographyInspector: M5CharacterInspector | null;
}

interface ViewState {
  readonly initialWorldId: string;
  readonly initialRevision: number;
  lockState: M5LockPhase;
  summary: M5WorldSummary | null;
  roster: M5CharacterRoster | null;
  inspector: M5CharacterInspector | null;
  clanView: M5ClanView | null;
  events: readonly M5ArchiveEvent[];
  contractEvents: readonly M5ArchiveEvent[];
  leadershipEvents: readonly M5ArchiveEvent[];
  sandboxEvents: readonly M5ArchiveEvent[];
  storedWorlds: readonly M5WorldListItem[];
  otherInspector: M5CharacterInspector | null;
  otherInspectorCharacterId: string | null;
  busy: boolean;
  advancing: boolean;
  refreshing: boolean;
  activeAdvance: { readonly commandId: string; readonly actorId: string; readonly months: number } | null;
  progress: M5AdvanceProgress | null;
  paused: M5PausedAdvance | null;
  lastControlledCharacterId: string | null;
  status: StatusState;
  initialLoadPending: boolean;
  selectTrainSkill: string;
  selectTravel: string;
  selectContract: string;
  selectAdvanceMonths: number;
  selectTeachMode: 'teacher' | 'learner';
  selectTeachOther: string;
  selectTeachSkill: string;
  fight: FightState;
  sandboxInput: string;
  commandSequence: number;
  history: HistoryViewState;
}

export function mountM5Playtest(
  root: HTMLElement,
  client: M5ClientPort,
  initialState: M5WorldState,
  onBack: () => void,
  worldLock: WorldLockPort,
): () => void {
  const state: ViewState = {
    initialWorldId: initialState.worldId,
    initialRevision: initialState.revision,
    lockState: 'pending',
    summary: null,
    roster: null,
    inspector: null,
    clanView: null,
    events: [],
    contractEvents: [],
    leadershipEvents: [],
    sandboxEvents: [],
    storedWorlds: [],
    otherInspector: null,
    otherInspectorCharacterId: null,
    busy: false,
    advancing: false,
    refreshing: false,
    activeAdvance: null,
    progress: null,
    paused: null,
    lastControlledCharacterId: null,
    status: { tone: 'idle', text: localizeM5Text('m5.status.loading') },
    initialLoadPending: true,
    selectTrainSkill: '',
    selectTravel: '',
    selectContract: '',
    selectAdvanceMonths: M5_ADVANCE_MONTH_OPTIONS[0],
    selectTeachMode: 'teacher',
    selectTeachOther: '',
    selectTeachSkill: '',
    fight: {
      allyIds: [],
      opponentIds: [],
      mode: 'sparring',
      objective: 'defeat',
      targetId: '',
      conditionKind: 'always',
      threshold: '4000',
      actionId: 'strike',
    },
    sandboxInput: '',
    commandSequence: 0,
    history: {
      filters: m5EmptyHistoryFilters(),
      opened: false,
      loading: false,
      status: { tone: 'idle', text: localizeM5Text('m5.history.unloaded') },
      page: null,
      displayPage: 0,
      pageCount: 1,
      bioCharacterId: '',
      bioLoading: false,
      bioStatus: { tone: 'idle', text: localizeM5Text('m5.history.bioIdle') },
      biography: null,
      biographyInspector: null,
    },
  };

  let disposed = false;
  let acquireRequest: Promise<WorldLockState>;
  try {
    acquireRequest = worldLock.acquire(initialState.worldId);
  } catch {
    acquireRequest = Promise.resolve('unavailable');
  }

  /* --------------------------------------------------------------------- */
  /* Skeleton                                                              */
  /* --------------------------------------------------------------------- */

  const view = el('div');
  view.className = 'm5-view';
  view.dataset.testid = 'm5-view';

  const header = el('header');
  const title = makeText('h1', 'm5.title');
  const subtitle = makeText('p', 'm5.subtitle');
  subtitle.className = 'subtitle';
  const lockStateElement = el('p');
  lockStateElement.className = 'lock-state m5-lock-state';
  lockStateElement.dataset.testid = 'm5-lock-state';
  lockStateElement.dataset.lock = 'locked';
  lockStateElement.setAttribute('role', 'status');
  lockStateElement.setAttribute('aria-live', 'polite');
  const readonlyReasonElement = el('p');
  readonlyReasonElement.className = 'action-reason';
  readonlyReasonElement.dataset.testid = 'm5-readonly-reason';
  header.append(title, subtitle, lockStateElement, readonlyReasonElement);
  view.append(header);

  const section = (testId: string, headingId: string, headingKey: M5UiTextKey): HTMLElement => {
    const element = el('section');
    element.className = 'card m5-panel';
    element.dataset.testid = testId;
    element.setAttribute('aria-labelledby', headingId);
    const heading = el('h2');
    heading.id = headingId;
    setText(heading, headingKey);
    element.append(heading);
    return element;
  };

  const worldPanel = section('m5-world', 'm5-world-heading', 'm5.world.heading');
  const summaryList = el('dl');
  summaryList.className = 'facts';
  summaryList.dataset.testid = 'm5-summary';
  worldPanel.append(summaryList);

  const contentHeading = makeText('h3', 'm5.content.heading');
  const contentSummary = el('div');
  contentSummary.className = 'm5-content-summary';
  contentSummary.dataset.testid = 'm5-content-summary';
  worldPanel.append(contentHeading, contentSummary);

  const worldButtons = el('div');
  worldButtons.className = 'buttons';
  const saveButton = makeButton('m5.world.save', 'm5-save');
  const exportButton = makeButton('m5.world.export', 'm5-export');
  const importButton = makeButton('m5.world.import', 'm5-import');
  const importFile = el('input');
  importFile.type = 'file';
  importFile.accept = 'application/json,.json';
  importFile.hidden = true;
  importFile.dataset.testid = 'm5-import-file';
  importFile.setAttribute('aria-label', localizeM5Text('m5.world.importFileLabel'));
  const backButton = makeButton('m5.world.back', 'm5-back');
  worldButtons.append(saveButton, exportButton, importButton, importFile, backButton);
  worldPanel.append(worldButtons);

  const worldActionReason = el('p');
  worldActionReason.className = 'action-reason';
  worldActionReason.dataset.testid = 'm5-world-action-reason';
  worldPanel.append(worldActionReason);

  const statusElement = el('p');
  statusElement.className = 'status m5-status';
  statusElement.dataset.testid = 'm5-status';
  statusElement.dataset.tone = 'idle';
  statusElement.setAttribute('role', 'status');
  statusElement.setAttribute('aria-live', 'polite');
  worldPanel.append(statusElement);

  const storedHeading = makeText('h3', 'm5.world.storedHeading');
  const storedList = el('div');
  storedList.dataset.testid = 'm5-stored-worlds';
  worldPanel.append(storedHeading, storedList);
  view.append(worldPanel);

  const layout = el('div');
  layout.className = 'm5-layout';
  layout.dataset.testid = 'm5-layout';
  const leftColumn = el('div');
  leftColumn.className = 'm5-column m5-map-column';
  const rightColumn = el('div');
  rightColumn.className = 'm5-column m5-detail-column';
  layout.append(leftColumn, rightColumn);
  view.append(layout);

  /* Map-like province overview. */
  const mapPanel = section('m5-map', 'm5-map-heading', 'm5.map.heading');
  const provinceList = el('ul');
  provinceList.className = 'm5-province-list';
  provinceList.dataset.testid = 'm5-provinces';
  mapPanel.append(provinceList);
  leftColumn.append(mapPanel);

  /* Advance controls. */
  const advancePanel = section('m5-advance-panel', 'm5-advance-heading', 'm5.advance.heading');
  const advanceLabel = el('label');
  advanceLabel.className = 'm5-field';
  const advanceLabelText = makeText('span', 'm5.advance.monthsLabel');
  const advanceMonthsSelect = el('select');
  advanceMonthsSelect.dataset.testid = 'm5-advance-months';
  advanceLabel.append(advanceLabelText, advanceMonthsSelect);
  advancePanel.append(advanceLabel);
  const advanceButtons = el('div');
  advanceButtons.className = 'buttons';
  const advanceButton = makeButton('m5.advance.start', 'm5-advance');
  const cancelButton = makeButton('m5.advance.cancel', 'm5-cancel-advance');
  const resumeButton = makeButton('m5.advance.resume', 'm5-resume-advance');
  advanceButtons.append(advanceButton, cancelButton, resumeButton);
  advancePanel.append(advanceButtons);
  const advanceReason = makeText('p', 'm5.advance.cancelHint');
  advanceReason.className = 'action-reason';
  advanceReason.dataset.testid = 'm5-advance-reason';
  const cancelReason = el('p');
  cancelReason.className = 'action-reason';
  cancelReason.dataset.testid = 'm5-cancel-reason';
  const resumeReason = el('p');
  resumeReason.className = 'action-reason';
  resumeReason.dataset.testid = 'm5-resume-reason';
  const advanceHint = makeText('p', 'm5.advance.policyHint');
  advanceHint.className = 'field-hint';
  advanceHint.dataset.testid = 'm5-advance-policy';
  const progressElement = makeText('p', 'm5.status.advanceIdle');
  progressElement.dataset.testid = 'm5-advance-progress';
  progressElement.setAttribute('aria-live', 'polite');
  const pauseHeading = makeText('h3', 'm5.advance.pauseHeading');
  const pauseElement = makeText('p', 'm5.advance.noPause');
  pauseElement.dataset.testid = 'm5-advance-pause';
  pauseElement.setAttribute('aria-live', 'polite');
  advancePanel.append(advanceReason, cancelReason, resumeReason, advanceHint, progressElement, pauseHeading, pauseElement);
  leftColumn.append(advancePanel);

  /* Character panel. */
  const characterPanel = section('m5-character-panel', 'm5-character-heading', 'm5.character.heading');
  const characterContent = el('div');
  characterContent.dataset.testid = 'm5-character-content';
  characterPanel.append(characterContent);
  leftColumn.append(characterPanel);

  /* Actions panel. */
  const actionsPanel = section('m5-actions', 'm5-actions-heading', 'm5.actions.heading');
  const actionBlock = (headingId: string, headingKey: M5UiTextKey): HTMLElement => {
    const block = el('div');
    block.className = 'm5-action-block';
    const heading = el('h3');
    heading.id = headingId;
    setText(heading, headingKey);
    block.append(heading);
    return block;
  };
  const labelledSelect = (labelKey: M5UiTextKey, testId: string): { label: HTMLLabelElement; select: HTMLSelectElement } => {
    const label = el('label');
    label.className = 'm5-field';
    label.append(makeText('span', labelKey));
    const select = el('select');
    select.dataset.testid = testId;
    label.append(select);
    return { label, select };
  };

  /* Train */
  const trainBlock = actionBlock('m5-train-heading', 'm5.actions.trainHeading');
  const trainSelectField = labelledSelect('m5.actions.skillLabel', 'm5-train-skill');
  const trainButton = makeButton('m5.actions.trainButton', 'm5-train');
  const trainReason = el('p');
  trainReason.className = 'action-reason';
  trainReason.dataset.testid = 'm5-train-reason';
  trainBlock.append(trainSelectField.label, trainButton, trainReason);
  actionsPanel.append(trainBlock);

  /* Travel */
  const travelBlock = actionBlock('m5-travel-heading', 'm5.actions.travelHeading');
  const travelSelectField = labelledSelect('m5.actions.travelLabel', 'm5-travel-destination');
  const travelButton = makeButton('m5.actions.travelButton', 'm5-travel');
  const travelReason = el('p');
  travelReason.className = 'action-reason';
  travelReason.dataset.testid = 'm5-travel-reason';
  travelBlock.append(travelSelectField.label, travelButton, travelReason);
  actionsPanel.append(travelBlock);

  /* Contracts */
  const contractBlock = actionBlock('m5-contract-heading', 'm5.actions.contractHeading');
  const contractList = el('ul');
  contractList.className = 'm5-list';
  contractList.dataset.testid = 'm5-contracts';
  const contractSelectField = labelledSelect('m5.actions.contractLabel', 'm5-contract-select');
  const acceptButton = makeButton('m5.actions.acceptButton', 'm5-accept-contract');
  const contractReason = el('p');
  contractReason.className = 'action-reason';
  contractReason.dataset.testid = 'm5-contract-reason';
  contractBlock.append(contractList, contractSelectField.label, acceptButton, contractReason);
  actionsPanel.append(contractBlock);

  /* Fight */
  const fightBlock = actionBlock('m5-fight-heading', 'm5.actions.fightHeading');
  const allyField = makeMultiCheckboxField('m5.actions.alliesLabel', 'm5-fight-allies', () => { onAllyChange(); });
  const opponentField = makeMultiCheckboxField('m5.actions.opponentsLabel', 'm5-fight-opponents', () => { onOpponentChange(); });
  const modeField = labelledSelect('m5.actions.modeLabel', 'm5-fight-mode');
  const objectiveField = labelledSelect('m5.actions.objectiveLabel', 'm5-fight-objective');
  const targetField = labelledSelect('m5.actions.targetLabel', 'm5-fight-target');
  const conditionField = labelledSelect('m5.actions.conditionLabel', 'm5-fight-condition');
  const thresholdLabel = el('label');
  thresholdLabel.className = 'm5-field';
  thresholdLabel.append(makeText('span', 'm5.actions.thresholdLabel'));
  const thresholdInput = el('input');
  thresholdInput.type = 'number';
  thresholdInput.min = '0';
  thresholdInput.max = '10000';
  thresholdInput.step = '1';
  thresholdInput.dataset.testid = 'm5-fight-threshold';
  thresholdLabel.append(thresholdInput);
  const actionField = labelledSelect('m5.actions.actionLabel', 'm5-fight-action');
  const fightHint = makeText('p', 'm5.actions.fightHint');
  fightHint.className = 'field-hint';
  const fightButton = makeButton('m5.actions.fightButton', 'm5-start-combat');
  const fightReason = el('p');
  fightReason.className = 'action-reason';
  fightReason.dataset.testid = 'm5-fight-reason';
  fightBlock.append(
    allyField.field, opponentField.field, modeField.label, objectiveField.label,
    targetField.label, conditionField.label, thresholdLabel, actionField.label,
    fightHint, fightButton, fightReason,
  );
  actionsPanel.append(fightBlock);

  /* Avoid conflict */
  const avoidBlock = actionBlock('m5-avoid-heading', 'm5.actions.avoidHeading');
  const avoidHint = makeText('p', 'm5.actions.avoidHint');
  avoidHint.className = 'field-hint';
  const avoidList = el('ul');
  avoidList.className = 'm5-list';
  avoidList.dataset.testid = 'm5-avoid-list';
  const avoidReason = el('p');
  avoidReason.className = 'action-reason';
  avoidReason.dataset.testid = 'm5-avoid-reason';
  avoidBlock.append(avoidHint, avoidList, avoidReason);
  actionsPanel.append(avoidBlock);

  /* Teach */
  const teachBlock = actionBlock('m5-teach-heading', 'm5.actions.teachHeading');
  const teachModeField = labelledSelect('m5.actions.teachModeLabel', 'm5-teach-mode');
  const teachOtherField = labelledSelect('m5.actions.teachOtherLabel', 'm5-teach-other');
  const teachSkillField = labelledSelect('m5.actions.teachSkillLabel', 'm5-teach-skill');
  const teachHint = makeText('p', 'm5.actions.teachHintTeacher');
  teachHint.className = 'field-hint';
  teachHint.dataset.testid = 'm5-teach-hint';
  const teachButton = makeButton('m5.actions.teachButton', 'm5-teach');
  const teachReason = el('p');
  teachReason.className = 'action-reason';
  teachReason.dataset.testid = 'm5-teach-reason';
  teachBlock.append(teachModeField.label, teachOtherField.label, teachSkillField.label, teachHint, teachButton, teachReason);
  actionsPanel.append(teachBlock);
  rightColumn.append(actionsPanel);

  /* Clan panel */
  const clanPanel = section('m5-clan-panel', 'm5-clan-heading', 'm5.clan.heading');
  const clanContent = el('div');
  clanContent.dataset.testid = 'm5-clan-content';
  clanPanel.append(clanContent);
  rightColumn.append(clanPanel);

  /* Sandbox panel */
  const sandboxPanel = section('m5-sandbox', 'm5-sandbox-heading', 'm5.sandbox.heading');
  const sandboxStandard = makeText('p', 'm5.sandbox.standard', undefined, 'm5-sandbox-standard');
  const sandboxCurrent = el('p');
  sandboxCurrent.dataset.testid = 'm5-sandbox-current';
  const sandboxTag = el('span');
  sandboxTag.dataset.testid = 'm5-sandbox-tag';
  const sandboxNonStandard = el('p');
  sandboxNonStandard.className = 'action-reason';
  sandboxNonStandard.dataset.testid = 'm5-sandbox-nonstandard';
  const sandboxField = el('label');
  sandboxField.className = 'm5-field';
  sandboxField.append(makeText('span', 'm5.sandbox.inputLabel'));
  const sandboxInput = el('input');
  sandboxInput.type = 'number';
  sandboxInput.min = String(M5_LIFESPAN_SCALE_BP_MIN);
  sandboxInput.max = String(M5_LIFESPAN_SCALE_BP_MAX);
  sandboxInput.step = '100';
  sandboxInput.dataset.testid = 'm5-sandbox-input';
  sandboxField.append(sandboxInput);
  const sandboxButton = makeButton('m5.sandbox.apply', 'm5-sandbox-apply');
  const sandboxReason = el('p');
  sandboxReason.className = 'action-reason';
  sandboxReason.dataset.testid = 'm5-sandbox-reason';
  const sandboxChangeHeading = makeText('h3', 'm5.sandbox.lastChangeHeading');
  const sandboxChange = el('div');
  sandboxChange.dataset.testid = 'm5-sandbox-change';
  sandboxPanel.append(sandboxStandard, sandboxCurrent, sandboxNonStandard, sandboxField, sandboxButton, sandboxReason, sandboxChangeHeading, sandboxChange);
  rightColumn.append(sandboxPanel);

  /* Events panel */
  const eventsPanel = section('m5-event-panel', 'm5-events-heading', 'm5.events.heading');
  const eventList = el('ol');
  eventList.className = 'm5-event-list';
  eventList.dataset.testid = 'm5-events';
  eventsPanel.append(eventList);
  rightColumn.append(eventsPanel);

  /* History panel: complete validated archive browser and character biographies. */
  const historyPanel = section('m5-history', 'm5-history-heading', 'm5.history.heading');
  const historyNotice = makeText('p', 'm5.history.objectiveNotice', undefined, 'm5-history-notice');
  historyNotice.className = 'm5-history-notice';
  const historyMeta = el('p');
  historyMeta.className = 'm5-history-meta';
  historyMeta.dataset.testid = 'm5-history-meta';
  const historyIncomplete = el('p');
  historyIncomplete.className = 'm5-history-incomplete';
  historyIncomplete.dataset.testid = 'm5-history-incomplete';
  const historyStale = el('p');
  historyStale.className = 'm5-history-stale';
  historyStale.dataset.testid = 'm5-history-stale';
  const historyButtons = el('div');
  historyButtons.className = 'buttons';
  const historyOpenButton = makeButton('m5.history.open', 'm5-history-open');
  historyButtons.append(historyOpenButton);
  const historyStatus = el('p');
  historyStatus.className = 'status m5-history-status';
  historyStatus.dataset.testid = 'm5-history-status';
  historyStatus.dataset.tone = 'idle';
  historyStatus.setAttribute('role', 'status');
  historyStatus.setAttribute('aria-live', 'polite');

  const historyFiltersHeading = makeText('h3', 'm5.history.filtersHeading');
  const historyFilters = el('div');
  historyFilters.className = 'm5-history-filters';
  historyFilters.dataset.testid = 'm5-history-filters';
  const historyField = (labelKey: M5UiTextKey, testId: string, tag: 'select' | 'input'): {
    readonly label: HTMLLabelElement;
    readonly control: HTMLSelectElement | HTMLInputElement;
  } => {
    const label = el('label');
    label.className = 'm5-field';
    label.append(makeText('span', labelKey));
    const control = tag === 'select' ? el('select') : el('input');
    if (tag === 'input') {
      const input = control as HTMLInputElement;
      input.type = 'number';
      input.min = '0';
      input.step = '1';
    }
    control.dataset.testid = testId;
    label.append(control);
    return { label, control };
  };
  const historyTypeField = historyField('m5.history.typeLabel', 'm5-history-type', 'select');
  const historyCharacterField = historyField('m5.history.characterLabel', 'm5-history-character', 'select');
  const historyMonthFromField = historyField('m5.history.monthFromLabel', 'm5-history-month-from', 'input');
  const historyMonthToField = historyField('m5.history.monthToLabel', 'm5-history-month-to', 'input');
  const historyTypeSelect = historyTypeField.control as HTMLSelectElement;
  const historyCharacterSelect = historyCharacterField.control as HTMLSelectElement;
  const historyMonthFromInput = historyMonthFromField.control as HTMLInputElement;
  const historyMonthToInput = historyMonthToField.control as HTMLInputElement;
  historyFilters.append(
    historyTypeField.label, historyCharacterField.label,
    historyMonthFromField.label, historyMonthToField.label,
  );
  const historyFilterButtons = el('div');
  historyFilterButtons.className = 'buttons';
  const historyApplyButton = makeButton('m5.history.applyFilters', 'm5-history-apply');
  const historyResetButton = makeButton('m5.history.resetFilters', 'm5-history-reset');
  historyFilterButtons.append(historyApplyButton, historyResetButton);

  const historyPager = el('div');
  historyPager.className = 'm5-history-pager';
  const historyNewerButton = makeButton('m5.history.newer', 'm5-history-newer');
  const historyOlderButton = makeButton('m5.history.older', 'm5-history-older');
  const historyPageLabel = el('p');
  historyPageLabel.className = 'm5-history-page-label';
  historyPageLabel.dataset.testid = 'm5-history-page-label';
  historyPager.append(historyNewerButton, historyOlderButton, historyPageLabel);

  const historyTableLabel = makeText('p', 'm5.history.tableLabel', undefined, 'm5-history-table-label');
  historyTableLabel.className = 'm5-history-table-label';
  const historyScroll = el('div');
  historyScroll.className = 'm5-history-scroll';
  historyScroll.dataset.testid = 'm5-history-scroll';
  historyScroll.tabIndex = 0;
  historyScroll.setAttribute('aria-label', localizeM5Text('m5.history.tableLabel'));
  const historyTable = el('table');
  historyTable.className = 'm5-history-table';
  const historyTableHead = el('thead');
  const historyHeadRow = el('tr');
  for (const key of ['m5.history.colSequence', 'm5.history.colMonth', 'm5.history.colEvent', 'm5.history.colParticipants'] as const) {
    const th = el('th');
    th.setAttribute('scope', 'col');
    setText(th, key);
    historyHeadRow.append(th);
  }
  historyTableHead.append(historyHeadRow);
  const historyBody = el('tbody');
  historyBody.dataset.testid = 'm5-history-events';
  historyTable.append(historyTableHead, historyBody);
  historyScroll.append(historyTable);

  const historyBioHeading = makeText('h3', 'm5.history.bioHeading');
  const historyBioControls = el('div');
  historyBioControls.className = 'm5-history-bio-controls';
  const historyBioField = el('label');
  historyBioField.className = 'm5-field';
  historyBioField.append(makeText('span', 'm5.history.bioSelectLabel'));
  const historyBioSelect = el('select');
  historyBioSelect.dataset.testid = 'm5-history-bio-select';
  historyBioField.append(historyBioSelect);
  const historyBioOpenButton = makeButton('m5.history.bioOpen', 'm5-history-bio-open');
  historyBioControls.append(historyBioField, historyBioOpenButton);
  const historyBioStatus = el('p');
  historyBioStatus.className = 'status m5-history-bio-status';
  historyBioStatus.dataset.testid = 'm5-history-bio-status';
  historyBioStatus.dataset.tone = 'idle';
  historyBioStatus.setAttribute('role', 'status');
  historyBioStatus.setAttribute('aria-live', 'polite');
  const historyBiography = el('div');
  historyBiography.className = 'm5-history-biography';
  historyBiography.dataset.testid = 'm5-history-biography';

  historyPanel.append(
    historyNotice, historyMeta, historyIncomplete, historyStale,
    historyButtons, historyStatus,
    historyFiltersHeading, historyFilters, historyFilterButtons,
    historyPager, historyTableLabel, historyScroll,
    historyBioHeading, historyBioControls, historyBioStatus, historyBiography,
  );
  view.append(historyPanel);

  root.replaceChildren(view);

  /* --------------------------------------------------------------------- */
  /* Status / helpers                                                      */
  /* --------------------------------------------------------------------- */

  function statusPrefix(tone: Tone): string {
    if (tone === 'good') return localizeM5Text('m5.status.prefixGood');
    if (tone === 'bad') return localizeM5Text('m5.status.prefixBad');
    if (tone === 'warn') return localizeM5Text('m5.status.prefixWarn');
    return '';
  }

  function renderStatus(): void {
    statusElement.textContent = `${statusPrefix(state.status.tone)}${state.status.text}`;
    statusElement.dataset.tone = state.status.tone;
  }

  function setStatus(tone: Tone, key: M5UiTextKey, params?: Readonly<Record<string, string | number>>): void {
    state.status = { tone, text: localizeM5Text(key, params) };
    renderStatus();
  }

  function setStatusMessage(tone: Tone, message: string): void {
    state.status = { tone, text: message };
    renderStatus();
  }

  function writable(): boolean {
    return state.lockState === 'owned';
  }

  function renderLockState(): void {
    const phase = state.lockState;
    const availability = m5LockAvailability(phase);
    let displayLock: WorldLockState;
    let statusKey: M5UiTextKey;
    if (phase === 'owned') {
      displayLock = 'owned';
      statusKey = 'm5.lock.stateOwned';
    } else if (phase === 'unavailable') {
      displayLock = 'unavailable';
      statusKey = 'm5.lock.stateUnavailable';
    } else if (phase === 'locked') {
      displayLock = 'locked';
      statusKey = 'm5.lock.stateLocked';
    } else {
      displayLock = 'locked';
      statusKey = 'm5.lock.statePending';
    }
    lockStateElement.dataset.lock = displayLock;
    setText(lockStateElement, statusKey);
    readonlyReasonElement.textContent = availability.enabled ? '' : availability.reason;
  }

  function writeGuard(): boolean {
    const availability = m5LockAvailability(state.lockState);
    if (availability.enabled) return true;
    setStatusMessage('warn', availability.reason);
    return false;
  }

  function actionGate(availability: M5Availability): M5Availability {
    return m5ActionGate({
      availability,
      lockState: state.lockState,
      busy: state.busy,
      advancing: state.advancing,
      refreshing: state.refreshing,
    });
  }

  function interactionGated(): boolean {
    return m5InteractionGated({
      busy: state.busy,
      advancing: state.advancing,
      refreshing: state.refreshing,
    });
  }

  function controlledActor(): M5CharacterRosterEntry | null {
    const actorId = state.summary?.controlledCharacterId;
    if (actorId === null || actorId === undefined) return null;
    const entry = state.roster?.characters.find((character) => character.characterId === actorId);
    return entry ?? state.summary?.controlledCharacter ?? null;
  }

  function naming(): M5EventNaming {
    return {
      characterName: (characterId) => m5CharacterNameById(state.roster, characterId),
      clanName: (clanId) => m5ClanDisplayName(state.clanView, clanId),
    };
  }

  function applyReason(element: HTMLElement, availability: M5Availability): void {
    element.textContent = availability.enabled ? '' : availability.reason;
  }

  /* --------------------------------------------------------------------- */
  /* Query helpers                                                         */
  /* --------------------------------------------------------------------- */

  async function querySummary(): Promise<M5WorldSummary> {
    const result = await client.query({ kind: 'world_summary' });
    if (result.kind !== 'world_summary') throw new Error(localizeM5Text('m5.error.generic'));
    return result.value;
  }

  async function queryRoster(): Promise<M5CharacterRoster> {
    const result = await client.query({ kind: 'character_roster' });
    if (result.kind !== 'character_roster') throw new Error(localizeM5Text('m5.error.generic'));
    return result.value;
  }

  async function queryClanView(): Promise<M5ClanView> {
    const result = await client.query({ kind: 'clan_view' });
    if (result.kind !== 'clan_view') throw new Error(localizeM5Text('m5.error.generic'));
    return result.value;
  }

  async function queryRecentEvents(): Promise<readonly M5ArchiveEvent[]> {
    const result = await client.query({ kind: 'recent_events', payload: { limit: 200 } });
    if (result.kind !== 'recent_events') throw new Error(localizeM5Text('m5.error.generic'));
    return result.value;
  }

  async function fetchArchiveEvents(
    types: readonly string[],
    pageSize: number,
    maxPages: number,
  ): Promise<M5ArchiveEvent[]> {
    const events: M5ArchiveEvent[] = [];
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
      const result = await client.query({
        kind: 'archive_history',
        payload: { pageIndex, pageSize, filters: { types: [...types] } },
      });
      if (result.kind !== 'archive_history') break;
      events.push(...result.value.events);
      if (!result.value.hasNext) break;
    }
    return events;
  }

  async function fetchLatestArchiveEvents(
    filters: { readonly types?: readonly string[]; readonly participantId?: string },
    pageSize = 200,
  ): Promise<M5ArchiveEvent[]> {
    const payloadFilters = {
      ...(filters.types === undefined ? {} : { types: [...filters.types] }),
      ...(filters.participantId === undefined ? {} : { participantId: filters.participantId }),
    };
    const first = await client.query({
      kind: 'archive_history',
      payload: { pageIndex: 0, pageSize, filters: payloadFilters },
    });
    if (first.kind !== 'archive_history') return [];
    const matched = first.value.matchedEventCount;
    const lastPageIndex = matched <= pageSize ? 0 : Math.floor((matched - 1) / pageSize);
    if (lastPageIndex === 0) return [...first.value.events];
    const last = await client.query({
      kind: 'archive_history',
      payload: { pageIndex: lastPageIndex, pageSize, filters: payloadFilters },
    });
    if (last.kind !== 'archive_history') return [...first.value.events];
    return [...last.value.events];
  }

  async function queryInspector(characterId: string): Promise<M5CharacterInspector | null> {
    const result = await client.query({ kind: 'character_inspector', payload: { characterId } });
    if (result.kind !== 'character_inspector') return null;
    const value = result.value;
    if ('error' in value) return null;
    return value;
  }

  async function queryArchiveHistoryPage(
    filters: M5ArchiveHistoryFilters,
    pageIndex: number,
    pageSize: number,
  ): Promise<M5ArchiveHistoryPage> {
    const payloadFilters = {
      ...(filters.types === undefined ? {} : { types: [...filters.types] }),
      ...(filters.participantId === undefined ? {} : { participantId: filters.participantId }),
      ...(filters.monthFrom === undefined ? {} : { monthFrom: filters.monthFrom }),
      ...(filters.monthTo === undefined ? {} : { monthTo: filters.monthTo }),
    };
    const result = await client.query({
      kind: 'archive_history',
      payload: { pageIndex, pageSize, filters: payloadFilters },
    });
    if (result.kind !== 'archive_history') throw new Error(localizeM5Text('m5.error.generic'));
    return result.value;
  }

  /* --------------------------------------------------------------------- */
  /* Refresh                                                               */
  /* --------------------------------------------------------------------- */

  async function refresh(): Promise<void> {
    state.refreshing = true;
    try {
      const summary = await querySummary();
      const previousWorldId = state.summary?.worldId ?? null;
      const controlledId = summary.controlledCharacterId;
      const roster = await queryRoster();
      const clanView = await queryClanView();
      const recentEvents = await queryRecentEvents();
      const controlledHistory = controlledId === null
        ? []
        : await fetchLatestArchiveEvents({ participantId: controlledId });
      const controllerHistory = await fetchLatestArchiveEvents({ types: M5_CONTROLLER_EVENT_TYPES });
      const feedEvents = [...recentEvents, ...controlledHistory, ...controllerHistory];
      const contractEvents = await fetchArchiveEvents(CONTRACT_EVENT_TYPES, 200, 10);
      const leadershipEvents = await fetchArchiveEvents(['clan_leader_changed'], 100, 10);
      const sandboxEvents = await fetchArchiveEvents(['sandbox_settings_changed'], 50, 10);
      let storedWorlds: readonly M5WorldListItem[] = [];
      try {
        storedWorlds = await client.listStored();
      } catch {
        storedWorlds = [];
      }

      const displayId = controlledId
        ?? state.lastControlledCharacterId
        ?? roster.focusCharacterId
        ?? roster.characters[0]?.characterId
        ?? null;
      let inspector: M5CharacterInspector | null = null;
      if (displayId !== null) {
        inspector = await queryInspector(displayId);
      }

      const actor = roster.characters.find((entry) => entry.characterId === controlledId)
        ?? summary.controlledCharacter
        ?? null;

      state.summary = summary;
      state.roster = roster;
      state.clanView = clanView;
      state.events = feedEvents;
      state.contractEvents = contractEvents;
      state.leadershipEvents = m5LeadershipEvents(leadershipEvents);
      state.sandboxEvents = m5SandboxEvents(sandboxEvents);
      state.storedWorlds = storedWorlds;
      state.inspector = inspector;
      if (controlledId !== null) state.lastControlledCharacterId = controlledId;
      if (previousWorldId !== null && previousWorldId !== summary.worldId) resetHistoryState();

      const teachCandidates = m5TeachCandidates(roster, actor);
      const candidateIds = teachCandidates.map((entry) => entry.characterId);
      if (!candidateIds.includes(state.selectTeachOther)) {
        state.selectTeachOther = candidateIds[0] ?? '';
        state.otherInspector = null;
        state.otherInspectorCharacterId = null;
      }
      if (state.selectTeachOther.length > 0) {
        if (state.otherInspectorCharacterId !== state.selectTeachOther || state.otherInspector === null) {
          state.otherInspector = await queryInspector(state.selectTeachOther);
          state.otherInspectorCharacterId = state.selectTeachOther;
        }
      } else {
        state.otherInspector = null;
        state.otherInspectorCharacterId = null;
      }

      const skillIds = actor?.skillIds ?? [];
      if (!skillIds.includes(state.selectTrainSkill)) state.selectTrainSkill = skillIds[0] ?? '';
      if (state.sandboxInput.length === 0) state.sandboxInput = String(summary.sandbox.lifespanScaleBp);
      if (!(M5_PROVINCE_IDS as readonly string[]).includes(state.selectTravel)
        || state.selectTravel === actor?.locationId) {
        state.selectTravel = M5_PROVINCE_IDS.find((provinceId) => provinceId !== actor?.locationId) ?? '';
      }
      const openContracts = m5ContractsFromEvents(contractEvents).filter((contract) => contract.status === 'open');
      if (!openContracts.some((contract) => contract.contractId === state.selectContract)) {
        state.selectContract = openContracts[0]?.contractId ?? '';
      }
      if (!(M5_ADVANCE_MONTH_OPTIONS as readonly number[]).includes(state.selectAdvanceMonths)) {
        state.selectAdvanceMonths = M5_ADVANCE_MONTH_OPTIONS[0];
      }
      if (!skillIds.includes(state.selectTeachSkill)) state.selectTeachSkill = skillIds[0] ?? '';

      clampFight(actor, roster);
      if (state.initialLoadPending) {
        state.initialLoadPending = false;
        state.status = { tone: 'idle', text: localizeM5Text('m5.status.ready') };
      }
    } catch (error) {
      state.initialLoadPending = false;
      setStatus('bad', 'm5.status.loadingFailed', { message: m5ErrorMessage(error) });
    }
    state.refreshing = false;
    renderAll();
  }

  function clampFight(actor: M5CharacterRosterEntry | null, roster: M5CharacterRoster | null): void {
    const candidates = m5FightCandidates(roster, actor);
    const candidateIds = candidates.map((entry) => entry.characterId);
    if (!actor) {
      state.fight.allyIds = [];
      state.fight.opponentIds = [];
      state.fight.targetId = '';
      return;
    }
    const allies = [...new Set([actor.characterId, ...state.fight.allyIds])]
      .filter((id) => id === actor.characterId || candidateIds.includes(id))
      .slice(0, M4_MAX_TEAM_SIZE);
    state.fight.allyIds = allies;
    const allySet = new Set(allies);
    const opponentPool = candidateIds.filter((id) => !allySet.has(id));
    let opponents = state.fight.opponentIds.filter((id) => opponentPool.includes(id));
    if (opponents.length === 0 && opponentPool.length > 0) opponents = [opponentPool[0]!];
    state.fight.opponentIds = opponents.slice(0, M4_MAX_TEAM_SIZE);
    if (state.fight.objective === 'defeat') {
      state.fight.targetId = '';
    } else {
      const source = state.fight.objective === 'capture' ? state.fight.opponentIds : state.fight.allyIds;
      if (!source.includes(state.fight.targetId)) state.fight.targetId = source[0] ?? '';
    }
  }

  /* --------------------------------------------------------------------- */
  /* Renderers                                                             */
  /* --------------------------------------------------------------------- */

  function renderWorldFacts(): void {
    const summary = state.summary;
    const entries: Array<{ label: M5UiTextKey; value: string; testId: string }> = [
      {
        label: 'm5.world.worldId',
        value: summary ? localizeM5Text('m5.world.worldIdValue') : '',
        testId: 'm5-summary-world-id',
      },
      { label: 'm5.world.seed', value: summary?.seed ?? '', testId: 'm5-summary-seed' },
      { label: 'm5.world.revision', value: String(summary?.revision ?? state.initialRevision), testId: 'm5-summary-revision' },
      {
        label: 'm5.world.month',
        value: summary ? localizeM5Text('m5.world.monthIndexValue', { monthIndex: summary.monthIndex }) : '',
        testId: 'm5-summary-month',
      },
      {
        label: 'm5.world.calendar',
        value: summary ? localizeM5Text('m5.world.yearMonth', { year: summary.calendar.year, month: summary.calendar.month }) : '',
        testId: 'm5-summary-calendar',
      },
      {
        label: 'm5.world.controlled',
        value: summary
          ? summary.controlledCharacter
            ? m5CharacterName(summary.controlledCharacter)
            : localizeM5Text('m5.world.observer')
          : '',
        testId: 'm5-summary-controlled',
      },
      {
        label: 'm5.world.origin',
        value: summary
          ? summary.origin === 'new'
            ? localizeM5Text('m5.world.originNew')
            : localizeM5Text('m5.world.originMigrated')
          : '',
        testId: 'm5-summary-origin',
      },
      { label: 'm5.world.engineVersion', value: summary?.engineVersion ?? '', testId: 'm5-summary-engine-version' },
      { label: 'm5.world.schemaVersion', value: summary ? String(summary.schemaVersion) : '', testId: 'm5-summary-schema-version' },
      { label: 'm5.world.contentHash', value: summary?.contentHash ?? '', testId: 'm5-summary-content-hash' },
    ];
    summaryList.replaceChildren();
    for (const entry of entries) {
      const dt = el('dt');
      setText(dt, entry.label);
      const dd = el('dd');
      dd.dataset.testid = entry.testId;
      if (entry.testId === 'm5-summary-world-id') {
        dd.dataset.worldId = summary?.worldId ?? state.initialWorldId;
      }
      if (entry.testId === 'm5-summary-origin' && summary !== null) {
        dd.dataset.origin = summary.origin;
      }
      dd.textContent = entry.value;
      summaryList.append(dt, dd);
    }
  }

  function renderContentSummary(): void {
    const summary = state.summary;
    contentSummary.replaceChildren();
    if (!summary) return;
    const counts: Array<{ label: M5UiTextKey; value: number; testId: string }> = [
      { label: 'm5.content.namedNpcs', value: summary.contentCounts.namedNpcs, testId: 'm5-content-named-npcs' },
      { label: 'm5.content.clans', value: summary.contentCounts.clans, testId: 'm5-content-clans' },
      { label: 'm5.content.settlements', value: summary.contentCounts.settlements, testId: 'm5-content-settlements' },
      { label: 'm5.content.bloodlines', value: summary.contentCounts.bloodlines, testId: 'm5-content-bloodlines' },
      { label: 'm5.content.techniques', value: summary.contentCounts.techniques, testId: 'm5-content-techniques' },
      { label: 'm5.content.professions', value: summary.contentCounts.professions, testId: 'm5-content-professions' },
    ];
    for (const count of counts) {
      const span = el('span');
      span.dataset.testid = count.testId;
      span.textContent = localizeM5Text('m5.content.countValue', {
        label: localizeM5Text(count.label),
        value: count.value,
      });
      contentSummary.append(span);
    }
  }

  function renderWorldButtons(): void {
    const busyReason = state.busy
      ? localizeM5Text('m5.reason.busy')
      : state.advancing
        ? localizeM5Text('m5.reason.busyAdvancing')
        : state.refreshing
          ? localizeM5Text('m5.reason.refreshing')
          : '';
    const busy = interactionGated();
    const lockAvailability = m5LockAvailability(state.lockState);
    saveButton.disabled = busy || !lockAvailability.enabled;
    exportButton.disabled = busy;
    importButton.disabled = busy || !lockAvailability.enabled;
    worldActionReason.textContent = busyReason.length > 0
      ? busyReason
      : lockAvailability.enabled ? '' : lockAvailability.reason;
  }

  function renderStoredWorlds(): void {
    storedList.replaceChildren();
    if (state.storedWorlds.length === 0) {
      storedList.append(makeText('p', 'm5.world.noStored'));
      return;
    }
    const list = el('ul');
    list.className = 'm5-list';
    for (const item of state.storedWorlds) {
      const row = el('li');
      const label = el('span');
      label.dataset.worldId = item.worldId;
      label.textContent = `${localizeM5Text('m5.world.storedEntry', { revision: item.revision })}${item.compatibility === 'corrupt'
        ? localizeM5Text('m5.world.compatibilityCorrupt')
        : localizeM5Text('m5.world.compatibilityCurrent')}`;
      const button = makeButton('m5.world.load', `m5-load-world-${item.worldId}`);
      button.disabled = interactionGated();
      button.addEventListener('click', () => { void loadStoredWorld(item.worldId); });
      row.append(label, button);
      list.append(row);
    }
    storedList.append(list);
  }

  function renderProvinces(): void {
    provinceList.replaceChildren();
    const controlledId = state.summary?.controlledCharacterId ?? null;
    for (const province of m5ProvinceOverview(state.roster, controlledId)) {
      const item = el('li');
      item.dataset.testid = `m5-province-${province.provinceId}`;
      item.textContent = localizeM5Text('m5.map.count', {
        province: localizeProvinceId(province.provinceId),
        living: province.livingCount,
      });
      if (province.controlledPresent) {
        item.dataset.controlled = 'true';
        const marker = el('span');
        marker.className = 'm5-marker';
        marker.textContent = localizeM5Text('m5.map.controlledHere');
        item.append(marker);
      }
      provinceList.append(item);
    }
  }

  function renderAdvance(): void {
    setOptions(advanceMonthsSelect, M5_ADVANCE_MONTH_OPTIONS.map((months) => ({
      value: String(months),
      label: localizeM5Text('m5.advance.monthsOption', { months }),
      selected: months === state.selectAdvanceMonths,
    })));
    advanceMonthsSelect.value = String(state.selectAdvanceMonths);
    const busy = state.busy;
    const advancing = state.advancing;
    const controlsBusy = interactionGated();
    const startAvailability = actionGate(m5AdvanceAvailability(state.summary, advancing, busy));
    advanceButton.disabled = !startAvailability.enabled;
    advanceReason.textContent = startAvailability.enabled ? localizeM5Text('m5.advance.cancelHint') : startAvailability.reason;
    advanceMonthsSelect.disabled = controlsBusy || !writable();
    cancelButton.disabled = !advancing;
    cancelReason.textContent = advancing ? '' : localizeM5Text('m5.reason.cancelNotRunning');
    const resumeAvailability = actionGate(m5ResumeAvailability(state.paused, state.summary, advancing, busy));
    resumeButton.disabled = !resumeAvailability.enabled;
    const heirResume = state.paused !== null && state.summary !== null
      && state.summary.controlledCharacterId !== null
      && state.summary.controlledCharacterId !== state.paused.actorId;
    setText(resumeButton, heirResume ? 'm5.advance.resumeWithHeir' : 'm5.advance.resume');
    resumeReason.textContent = resumeAvailability.enabled ? '' : resumeAvailability.reason;
    if (state.progress !== null) {
      progressElement.textContent = localizeM5Text('m5.status.advanceProgress', {
        completed: state.progress.completedMonths,
        total: state.progress.totalMonths,
        revision: state.progress.revision,
        monthIndex: state.progress.monthIndex,
      });
    } else {
      setText(progressElement, 'm5.status.advanceIdle');
    }
    if (state.paused !== null) {
      const reasonLabel = state.paused.pauseReason === null
        ? localizeM5Text('m5.advance.pauseCancelled')
        : m5PauseReasonLabel(state.paused.pauseReason);
      pauseElement.textContent = localizeM5Text('m5.advance.pauseLine', {
        reason: reasonLabel,
        completed: state.paused.monthsCompleted,
        total: state.paused.monthsRequested,
      });
      pauseElement.dataset.paused = state.paused.pauseReason ?? 'cancelled';
    } else {
      setText(pauseElement, 'm5.advance.noPause');
      delete pauseElement.dataset.paused;
    }
  }

  function renderCharacter(): void {
    characterContent.replaceChildren();
    const inspector = state.inspector;
    if (!inspector) {
      characterContent.append(makeText('p', 'm5.character.loading'));
      return;
    }
    const character = inspector.character;
    const clans = state.clanView;
    const clanLeader = character.clanId !== null ? m5ClanLeaderName(clans, state.roster, character.clanId) : null;
    const facts = el('dl');
    facts.className = 'facts';
    const addFact = (labelKey: M5UiTextKey, value: string, testId?: string): void => {
      const dt = el('dt');
      setText(dt, labelKey);
      const dd = el('dd');
      dd.textContent = value;
      if (testId !== undefined) dd.dataset.testid = testId;
      facts.append(dt, dd);
    };
    addFact('m5.character.name', m5CharacterName(character), 'm5-character-name');
    addFact('m5.character.controlStatus', inspector.succession.controlled
      ? localizeM5Text('m5.character.controlControlled')
      : localizeM5Text('m5.character.controlObserver'), 'm5-character-control');
    addFact('m5.character.age', m5AgeText(character.ageMonths));
    addFact('m5.character.birthMonth', localizeM5Text('m5.world.monthIndexValue', { monthIndex: character.birthMonthIndex }));
    addFact('m5.character.profession', m5ProfessionName(character), 'm5-character-profession');
    addFact('m5.character.bloodline', m5BloodlineName(character));
    addFact('m5.character.clan', character.clanId !== null ? m5ClanDisplayName(clans, character.clanId) : localizeM5Text('m5.character.none'));
    addFact('m5.character.clanLeader', clanLeader ?? localizeM5Text('m5.character.none'));
    addFact('m5.character.location', localizeProvinceId(character.locationId));
    addFact('m5.character.offices', m5OfficeNames(character.officeIds));
    addFact('m5.character.vitality', String(character.health.vitality));
    addFact('m5.character.energy', String(character.health.energy));
    const injuries = character.health.injuries.length === 0
      ? localizeM5Text('m5.character.noInjuries')
      : character.health.injuries
        .map((injury) => localizeInjury(injury.area, injury.level, injury.remainingRecoveryMonths))
        .join(localizeM5Text('m5.text.listSeparator'));
    addFact('m5.character.injuries', injuries);
    const captivity = character.health.captivity === null
      ? localizeM5Text('m5.character.noCaptivity')
      : localizeM5Text('m5.character.captiveOf', {
        captor: m5CharacterNameById(state.roster, character.health.captivity.captorCharacterId),
        month: character.health.captivity.capturedMonthIndex,
      });
    addFact('m5.character.captivity', captivity);
    if (character.status !== 'living') {
      addFact('m5.character.deathMonth', localizeM5Text('m5.world.monthIndexValue', { monthIndex: character.deathMonthIndex ?? 0 }));
      addFact('m5.character.deathCause', m5DeathCauseLabel(character.deathCause));
    }
    characterContent.append(facts);

    const sectionHeading = (key: M5UiTextKey): HTMLElement => {
      const heading = makeText('h3', key);
      characterContent.append(heading);
      return heading;
    };
    const listOf = (items: readonly string[], emptyKey: M5UiTextKey): void => {
      if (items.length === 0) {
        characterContent.append(makeText('p', emptyKey));
        return;
      }
      const list = el('ul');
      list.className = 'm5-list';
      for (const item of items) {
        const li = el('li');
        li.textContent = item;
        list.append(li);
      }
      characterContent.append(list);
    };

    sectionHeading('m5.character.skills');
    const skillEntries = Object.entries(inspector.values.skills)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([skillId, value]) => localizeM5Text('m5.character.skillValue', {
        skill: m5SkillName(skillId),
        xp: value.xp,
      }));
    listOf(skillEntries, 'm5.character.noSkills');

    sectionHeading('m5.character.techniques');
    const techniqueEntries = inspector.techniques.map((technique) => localizeM5Text('m5.character.techniqueValue', {
      technique: localizeContentKey(technique.displayNameKey),
      skill: m5SkillName(technique.skillId),
      xp: technique.masteryXp,
    }));
    listOf(techniqueEntries, 'm5.character.noSkills');

    sectionHeading('m5.character.activity');
    const activity = character.activity;
    if (activity === null) {
      characterContent.append(makeText('p', 'm5.character.activityIdle', undefined, 'm5-character-activity'));
    } else {
      const activityElement = el('div');
      activityElement.dataset.testid = 'm5-character-activity';
      activityElement.dataset.kind = activity.kind;
      const activityLine = el('p');
      if (activity.kind === 'train') {
        activityLine.textContent = localizeM5Text('m5.character.activityTrain', { target: m5SkillName(activity.targetId) });
      } else if (activity.kind === 'travel') {
        activityLine.textContent = localizeM5Text('m5.character.activityTravel', {
          destination: localizeProvinceId(activity.targetId),
        });
      } else {
        const teacher = activity.teacherId ?? activity.actorId;
        const learner = activity.learnerId ?? activity.actorId;
        activityLine.textContent = localizeM5Text('m5.character.activityTeach', {
          teacher: m5CharacterNameById(state.roster, teacher),
          learner: m5CharacterNameById(state.roster, learner),
          skill: m5SkillName(activity.targetId),
        });
      }
      activityElement.append(activityLine);
      const progressLine = makeText('p', 'm5.character.activityProgress', {
        remaining: activity.remainingMonths,
        duration: activity.durationMonths,
        progress: activity.progress,
      });
      activityElement.append(progressLine);
      if (activity.kind === 'travel') {
        const routeLine = makeText('p', 'm5.character.activityRoute', {
          legs: activity.edgeIds.length,
          arrivalMonth: activity.startMonthIndex + activity.durationMonths,
          destination: localizeProvinceId(activity.targetId),
        });
        routeLine.dataset.testid = 'm5-character-route';
        activityElement.append(routeLine);
      }
      characterContent.append(activityElement);
    }

    sectionHeading('m5.character.goals');
    listOf(inspector.goals.map((goal) => m5GoalLine(goal)), 'm5.character.noGoals');

    sectionHeading('m5.character.relationships');
    const relationshipLines = inspector.relationships.map((edge) => {
      const otherId = edge.fromId === character.characterId ? edge.toId : edge.fromId;
      return localizeM5Text('m5.character.relationshipLine', {
        name: m5CharacterNameById(state.roster, otherId),
        trust: edge.trust,
        affection: edge.affection,
        fear: edge.fear,
        obligation: edge.obligation,
        rivalry: edge.rivalry,
        month: edge.updatedMonthIndex,
      });
    });
    listOf(relationshipLines, 'm5.character.noRelationships');

    sectionHeading('m5.character.mentorLinks');
    const mentorLines: string[] = [];
    if (inspector.mentorLinks.teacherOf.length > 0) {
      mentorLines.push(localizeM5Text('m5.character.teacherOf', {
        names: inspector.mentorLinks.teacherOf
          .map((link) => m5CharacterNameById(state.roster, link.learnerId))
          .join(localizeM5Text('m5.text.listSeparator')),
      }));
    }
    if (inspector.mentorLinks.learnerOf.length > 0) {
      mentorLines.push(localizeM5Text('m5.character.learnerOf', {
        names: inspector.mentorLinks.learnerOf
          .map((link) => m5CharacterNameById(state.roster, link.teacherId))
          .join(localizeM5Text('m5.text.listSeparator')),
      }));
    }
    const teachingLines: string[] = [];
    if (inspector.completedTeachings.taught.length > 0) {
      teachingLines.push(localizeM5Text('m5.character.taughtLine', {
        names: inspector.completedTeachings.taught
          .map((record) => m5CharacterNameById(state.roster, record.learnerId))
          .join(localizeM5Text('m5.text.listSeparator')),
      }));
    }
    if (inspector.completedTeachings.learned.length > 0) {
      teachingLines.push(localizeM5Text('m5.character.learnedLine', {
        names: inspector.completedTeachings.learned
          .map((record) => m5CharacterNameById(state.roster, record.teacherId))
          .join(localizeM5Text('m5.text.listSeparator')),
      }));
    }
    listOf([...mentorLines, ...teachingLines], 'm5.character.noMentorLinks');
    if (teachingLines.length === 0) characterContent.append(makeText('p', 'm5.character.noCompletedTeachings'));

    sectionHeading('m5.character.succession');
    const successionList = el('ul');
    successionList.className = 'm5-list';
    const addSuccession = (text: string, testId?: string): void => {
      const li = el('li');
      li.textContent = text;
      if (testId !== undefined) li.dataset.testid = testId;
      successionList.append(li);
    };
    addSuccession(localizeM5Text('m5.character.successionStatus', {
      status: inspector.succession.controlled
        ? localizeM5Text('m5.character.controlControlled')
        : localizeM5Text('m5.character.controlObserver'),
    }));
    addSuccession(localizeM5Text('m5.character.leaderOf', {
      clans: inspector.succession.clanLeaderOf.length > 0
        ? inspector.succession.clanLeaderOf.map((clanId) => m5ClanDisplayName(state.clanView, clanId))
          .join(localizeM5Text('m5.text.listSeparator'))
        : localizeM5Text('m5.character.noClans'),
    }));
    const namesList = (ids: readonly string[]): string => ids.length > 0
      ? ids.map((id) => m5CharacterNameById(state.roster, id)).join(localizeM5Text('m5.text.listSeparator'))
      : localizeM5Text('m5.character.none');
    addSuccession(localizeM5Text('m5.character.biologicalParents', { names: namesList(inspector.succession.biologicalParentIds) }));
    addSuccession(localizeM5Text('m5.character.socialParents', { names: namesList(inspector.succession.socialParentIds) }));
    if (inspector.succession.children.length === 0) {
      addSuccession(localizeM5Text('m5.character.noChildren'));
    } else {
      addSuccession(localizeM5Text('m5.character.children', {
        names: inspector.succession.children
          .map((child) => localizeM5Text('m5.actions.otherOption', {
            name: m5CharacterNameById(state.roster, child.characterId),
            status: m5StatusLabel({ status: child.status }),
          }))
          .join(localizeM5Text('m5.text.listSeparator')),
      }));
    }
    const successorTierKeys = {
      descendant: 'm5.character.successorTierDescendant',
      blood: 'm5.character.successorTierBlood',
      social: 'm5.character.successorTierSocial',
      disciple: 'm5.character.successorTierDisciple',
    } as const;
    addSuccession(
      inspector.succession.successors.length === 0
        ? localizeM5Text('m5.character.noSuccessors')
        : localizeM5Text('m5.character.successors', {
            successors: inspector.succession.successors
              .map((successor, index) => localizeM5Text(
                successor.wouldInherit ? 'm5.character.successorItemPrimary' : 'm5.character.successorItem',
                {
                  index: index + 1,
                  name: m5CharacterNameById(state.roster, successor.characterId),
                  tier: localizeM5Text(successorTierKeys[successor.tier]),
                },
              ))
              .join(localizeM5Text('m5.character.successorSeparator')),
          }),
      'm5-successor-ranking',
    );
    characterContent.append(successionList);
  }

  function renderActions(): void {
    const summary = state.summary;
    const roster = state.roster;
    const actor = controlledActor();
    const controlledInspector = state.inspector;
    const controlsBusy = interactionGated();
    const controlsDisabled = controlsBusy || !writable();

    /* Train */
    const skillIds = actor?.skillIds ?? [];
    setOptions(trainSelectField.select, skillIds.map((skillId) => ({
      value: skillId,
      label: m5SkillName(skillId),
      selected: skillId === state.selectTrainSkill,
    })));
    trainSelectField.select.disabled = controlsDisabled || skillIds.length === 0;
    trainSelectField.select.value = state.selectTrainSkill;
    const trainAvailability = actionGate(m5TrainingAvailability(summary, state.selectTrainSkill));
    trainButton.disabled = !trainAvailability.enabled;
    applyReason(trainReason, trainAvailability);

    /* Travel */
    setOptions(travelSelectField.select, M5_PROVINCE_IDS.map((provinceId) => ({
      value: provinceId,
      label: localizeProvinceId(provinceId),
      selected: provinceId === state.selectTravel,
    })));
    travelSelectField.select.disabled = controlsDisabled;
    travelSelectField.select.value = state.selectTravel;
    const travelAvailability = actionGate(m5TravelAvailability(summary, state.selectTravel));
    travelButton.disabled = !travelAvailability.enabled;
    applyReason(travelReason, travelAvailability);

    /* Contracts */
    const contracts = m5ContractsFromEvents(state.contractEvents);
    const openContracts = contracts.filter((contract) => contract.status === 'open');
    contractList.replaceChildren();
    if (contracts.length === 0) {
      contractList.append(makeText('li', 'm5.actions.noContracts'));
    } else {
      for (const contract of contracts) {
        const li = el('li');
        li.dataset.contractId = contract.contractId;
        li.textContent = m5ContractLine(contract);
        contractList.append(li);
      }
    }
    setOptions(contractSelectField.select, openContracts.map((contract) => ({
      value: contract.contractId,
      label: m5ContractOptionLabel(contract),
      selected: contract.contractId === state.selectContract,
    })));
    contractSelectField.select.disabled = controlsDisabled || openContracts.length === 0;
    contractSelectField.select.value = state.selectContract;
    const selectedContract = openContracts.find((contract) => contract.contractId === state.selectContract) ?? null;
    let contractAvailability: M5Availability;
    if (openContracts.length === 0) {
      contractAvailability = actionGate({ enabled: false, reason: localizeM5Text('m5.reason.noContract') });
    } else {
      contractAvailability = actionGate(m5ContractAcceptAvailability(summary, selectedContract));
    }
    acceptButton.disabled = !contractAvailability.enabled;
    applyReason(contractReason, contractAvailability);

    /* Fight */
    const fight = state.fight;
    const candidates = m5FightCandidates(roster, actor);
    const allyChoices = actor ? [actor, ...candidates] : [];
    const allyOptionMap = new Map<string, M5CharacterRosterEntry>();
    for (const entry of allyChoices) allyOptionMap.set(entry.characterId, entry);
    allyField.setOptions([...allyOptionMap.values()].map((entry) => ({
      value: entry.characterId,
      label: m5CharacterName(entry),
      selected: fight.allyIds.includes(entry.characterId),
    })));
    allyField.setDisabled(controlsDisabled);
    const allySet = new Set(fight.allyIds);
    const opponentChoices = candidates.filter((entry) => !allySet.has(entry.characterId));
    opponentField.setOptions(opponentChoices.map((entry) => ({
      value: entry.characterId,
      label: m5CharacterName(entry),
      selected: fight.opponentIds.includes(entry.characterId),
    })));
    opponentField.setDisabled(controlsDisabled);
    setOptions(modeField.select, [
      { value: 'sparring', label: localizeM5Text('m5.actions.modeSparring'), selected: fight.mode === 'sparring' },
      { value: 'hostile', label: localizeM5Text('m5.actions.modeHostile'), selected: fight.mode === 'hostile' },
    ]);
    modeField.select.value = fight.mode;
    setOptions(objectiveField.select, (Object.keys(OBJECTIVE_LABELS) as FightState['objective'][]).map((kind) => ({
      value: kind,
      label: localizeM5Text(OBJECTIVE_LABELS[kind]),
      selected: fight.objective === kind,
    })));
    objectiveField.select.value = fight.objective;
    const targetSource = fight.objective === 'defeat'
      ? []
      : fight.objective === 'capture'
        ? fight.opponentIds
        : fight.allyIds;
    setOptions(targetField.select, targetSource.map((id) => ({
      value: id,
      label: m5CharacterNameById(roster, id),
      selected: id === fight.targetId,
    })));
    targetField.select.value = fight.targetId;
    targetField.select.disabled = controlsDisabled || fight.objective === 'defeat' || targetSource.length === 0;
    setOptions(conditionField.select, (Object.keys(FIGHT_CONDITION_LABELS) as FightState['conditionKind'][]).map((kind) => ({
      value: kind,
      label: localizeM5Text(FIGHT_CONDITION_LABELS[kind]),
      selected: fight.conditionKind === kind,
    })));
    conditionField.select.value = fight.conditionKind;
    thresholdInput.value = fight.threshold;
    thresholdInput.disabled = controlsDisabled
      || !(fight.conditionKind === 'energy_below' || fight.conditionKind === 'vitality_below');
    setOptions(actionField.select, M4_COMBAT_ACTION_IDS.map((actionId) => ({
      value: actionId,
      label: localizeM5Text(FIGHT_ACTION_LABELS[actionId]),
      selected: fight.actionId === actionId,
    })));
    actionField.select.value = fight.actionId;
    for (const control of [modeField.select, objectiveField.select, conditionField.select, actionField.select]) {
      control.disabled = controlsDisabled;
    }
    const fightAvailability = actionGate(m5FightAvailability({
      summary,
      roster,
      allyIds: fight.allyIds,
      opponentIds: fight.opponentIds,
      mode: fight.mode,
      objectiveKind: fight.objective,
      targetId: fight.targetId,
    }));
    fightButton.disabled = !fightAvailability.enabled;
    applyReason(fightReason, fightAvailability);

    /* Avoid conflict */
    avoidList.replaceChildren();
    let avoidGate: M5Availability;
    if (!summary || !actor || actor.status !== 'living') {
      avoidGate = actionGate({ enabled: false, reason: localizeM5Text('m5.reason.actorUnavailable') });
    } else {
      const avoidCandidates = m5AvoidCandidates(roster, actor);
      if (avoidCandidates.length === 0) {
        avoidGate = actionGate({ enabled: false, reason: localizeM5Text('m5.reason.noOpponents') });
      } else {
        avoidGate = actionGate(m5AvoidAvailability(summary, roster, avoidCandidates[0]!.characterId));
        for (const candidate of avoidCandidates) {
          const row = el('li');
          const label = el('span');
          label.textContent = localizeM5Text('m5.actions.avoidLine', {
            name: m5CharacterName(candidate),
            status: m5StatusLabel(candidate),
          });
          const button = makeButton('m5.actions.avoidButton', `m5-avoid-${candidate.characterId}`);
          button.disabled = !avoidGate.enabled;
          button.addEventListener('click', () => { void avoidConflict(candidate.characterId); });
          row.append(label, button);
          avoidList.append(row);
        }
      }
    }
    applyReason(avoidReason, avoidGate);

    /* Teach */
    const teachCandidates = m5TeachCandidates(roster, actor);
    setOptions(teachModeField.select, [
      { value: 'teacher', label: localizeM5Text('m5.actions.teachAsTeacher'), selected: state.selectTeachMode === 'teacher' },
      { value: 'learner', label: localizeM5Text('m5.actions.teachAsLearner'), selected: state.selectTeachMode === 'learner' },
    ]);
    teachModeField.select.value = state.selectTeachMode;
    setOptions(teachOtherField.select, teachCandidates.map((entry) => ({
      value: entry.characterId,
      label: localizeM5Text('m5.actions.otherOption', {
        name: m5CharacterName(entry),
        status: m5StatusLabel(entry),
      }),
      selected: entry.characterId === state.selectTeachOther,
    })));
    teachOtherField.select.value = state.selectTeachOther;
    const teachSkillIds = controlledInspector
      ? Object.keys(controlledInspector.values.skills).sort()
      : skillIds;
    setOptions(teachSkillField.select, teachSkillIds.map((skillId) => ({
      value: skillId,
      label: m5SkillName(skillId),
      selected: skillId === state.selectTeachSkill,
    })));
    teachSkillField.select.value = state.selectTeachSkill;
    teachModeField.select.disabled = controlsDisabled;
    teachOtherField.select.disabled = controlsDisabled || teachCandidates.length === 0;
    teachSkillField.select.disabled = controlsDisabled || teachSkillIds.length === 0;
    setText(teachHint, state.selectTeachMode === 'teacher' ? 'm5.actions.teachHintTeacher' : 'm5.actions.teachHintLearner');
    const teachAvailability = actionGate(m5TeachAvailability({
      mode: state.selectTeachMode,
      summary,
      roster,
      controlledInspector,
      otherInspector: state.otherInspector,
      otherCharacterId: state.selectTeachOther,
      skillId: state.selectTeachSkill,
    }));
    teachButton.disabled = !teachAvailability.enabled;
    applyReason(teachReason, teachAvailability);
  }

  function renderClans(): void {
    clanContent.replaceChildren();
    const clanView = state.clanView;
    if (!clanView) return;
    for (const clan of clanView.clans) {
      const block = el('div');
      block.className = 'm5-clan-block';
      block.dataset.testid = `m5-clan-${clan.clanId}`;
      const heading = el('h3');
      heading.textContent = m5ClanName(clan);
      block.append(heading);
      const leaderName = m5ClanLeaderName(clanView, state.roster, clan.clanId);
      const leaderLine = el('p');
      leaderLine.dataset.testid = 'm5-clan-leader';
      leaderLine.textContent = leaderName === null
        ? localizeM5Text('m5.clan.leaderVacant')
        : localizeM5Text('m5.clan.leader', { leader: leaderName });
      block.append(leaderLine);
      const countLine = makeText('p', 'm5.clan.membersCount', {
        active: clan.activeMemberCount,
        living: clan.livingActiveMemberCount,
      });
      block.append(countLine);
      if (clan.members.length === 0) {
        block.append(makeText('p', 'm5.clan.noMembers'));
      } else {
        const list = el('ul');
        list.className = 'm5-list m5-members';
        for (const member of clan.members) {
          const li = el('li');
          if (member.isLeader) li.dataset.leader = 'true';
          if (member.characterId === state.summary?.controlledCharacterId) li.dataset.controlled = 'true';
          const name = m5CharacterName(member);
          const status = m5StatusLabel(member);
          const leaderSuffix = member.isLeader ? localizeM5Text('m5.clan.memberLeader') : '';
          const officeSuffix = member.officeIds.length > 0
            ? localizeM5Text('m5.clan.memberOffice', { offices: m5OfficeNames(member.officeIds) })
            : '';
          li.textContent = localizeM5Text('m5.clan.memberLine', {
            name,
            status,
            leader: leaderSuffix,
            offices: officeSuffix,
          });
          list.append(li);
        }
        block.append(list);
      }
      clanContent.append(block);
    }
    const historyHeading = makeText('h3', 'm5.clan.leadershipHeading');
    const historyList = el('ol');
    historyList.className = 'm5-list';
    historyList.dataset.testid = 'm5-leadership-history';
    const leadership = [...state.leadershipEvents].reverse();
    if (leadership.length === 0) {
      historyList.append(makeText('li', 'm5.clan.noLeadershipHistory'));
    } else {
      for (const event of leadership) {
        const line = m5LeadershipLine(event, naming());
        if (line === null) continue;
        const li = el('li');
        li.textContent = line;
        historyList.append(li);
      }
    }
    clanContent.append(historyHeading, historyList);
  }

  function updateSandboxControls(): void {
    const requested = Number(state.sandboxInput);
    const availability = actionGate(m5SandboxAvailability(state.summary, requested));
    sandboxButton.disabled = !availability.enabled;
    applyReason(sandboxReason, availability);
    sandboxInput.disabled = interactionGated() || !writable();
  }

  function renderSandbox(): void {
    const summary = state.summary;
    if (!summary) {
      sandboxCurrent.replaceChildren();
      sandboxTag.textContent = '';
      sandboxNonStandard.textContent = '';
      sandboxChange.replaceChildren();
      updateSandboxControls();
      return;
    }
    const currentBp = summary.sandbox.lifespanScaleBp;
    const standard = currentBp === M5_STANDARD_LIFESPAN_SCALE_BP;
    sandboxCurrent.textContent = localizeM5Text('m5.sandbox.current', { value: currentBp });
    sandboxTag.textContent = standard
      ? localizeM5Text('m5.sandbox.standardTag')
      : localizeM5Text('m5.sandbox.nonStandardTag');
    sandboxCurrent.append(sandboxTag);
    sandboxCurrent.dataset.standard = standard ? 'true' : 'false';
    sandboxNonStandard.textContent = standard ? '' : localizeM5Text('m5.sandbox.nonStandardReason');
    if (state.sandboxInput.length === 0) state.sandboxInput = String(currentBp);
    sandboxInput.value = state.sandboxInput;
    sandboxChange.replaceChildren();
    const latest = state.sandboxEvents.at(-1);
    if (latest === undefined) {
      sandboxChange.append(makeText('p', 'm5.sandbox.noChange'));
    } else {
      const summaryLine = m5SandboxChangeSummary(latest, naming());
      if (summaryLine !== null) {
        const line = makeText('p', 'm5.sandbox.changeLine', {
          month: latest.monthIndex,
          actor: naming().characterName(eventActorId(latest)),
          before: eventBeforeAfter(latest).before,
          after: eventBeforeAfter(latest).after,
        }, 'm5-sandbox-change-line');
        if (summaryLine.length > 0) line.dataset.summary = summaryLine;
        sandboxChange.append(line);
      }
      sandboxChange.append(makeText('p', 'm5.sandbox.changeReason'));
    }
    updateSandboxControls();
  }

  function eventActorId(event: M5ArchiveEvent): string | null {
    const payload = (event as { readonly payload?: unknown }).payload;
    if (typeof payload !== 'object' || payload === null) return null;
    const value = (payload as { readonly actingCharacterId?: unknown }).actingCharacterId;
    return typeof value === 'string' ? value : null;
  }

  function eventBeforeAfter(event: M5ArchiveEvent): { before: number; after: number } {
    const payload = (event as { readonly payload?: unknown }).payload;
    if (typeof payload !== 'object' || payload === null) return { before: 0, after: 0 };
    const before = (payload as { readonly before?: { readonly lifespanScaleBp?: unknown } }).before;
    const after = (payload as { readonly after?: { readonly lifespanScaleBp?: unknown } }).after;
    return {
      before: typeof before?.lifespanScaleBp === 'number' ? before.lifespanScaleBp : 0,
      after: typeof after?.lifespanScaleBp === 'number' ? after.lifespanScaleBp : 0,
    };
  }

  function renderEvents(): void {
    eventList.replaceChildren();
    const controlledId = state.summary?.controlledCharacterId ?? null;
    const events = m5RelevantEvents(state.events, controlledId, 40);
    if (events.length === 0) {
      eventList.append(makeText('li', 'm5.events.empty'));
      return;
    }
    const names = naming();
    for (const event of events) {
      const li = el('li');
      li.textContent = m5EventLine(event, names);
      li.dataset.eventType = event.type;
      eventList.append(li);
    }
  }

  /* --------------------------------------------------------------------- */
  /* History view: complete archive browse and biographies                 */
  /* --------------------------------------------------------------------- */

  function resetHistoryState(): void {
    state.history.opened = false;
    state.history.loading = false;
    state.history.status = { tone: 'idle', text: localizeM5Text('m5.history.unloaded') };
    state.history.page = null;
    state.history.displayPage = 0;
    state.history.pageCount = 1;
    state.history.bioCharacterId = '';
    state.history.bioLoading = false;
    state.history.bioStatus = { tone: 'idle', text: localizeM5Text('m5.history.bioIdle') };
    state.history.biography = null;
    state.history.biographyInspector = null;
  }

  function biographyName(biography: M5CharacterBiography): string {
    if (biography.displayNameKey !== null) return localizeContentKey(biography.displayNameKey);
    return m5CharacterNameById(state.roster, biography.characterId);
  }

  function joinCharacterNames(characterIds: readonly string[]): string {
    if (characterIds.length === 0) return localizeM5Text('m5.character.none');
    return characterIds
      .map((characterId) => m5CharacterNameById(state.roster, characterId))
      .join(localizeM5Text('m5.text.listSeparator'));
  }

  function appendBiographyCategoryRecent(
    biography: M5CharacterBiography,
    category: M5HistoryBiographyCategory,
  ): void {
    const note = makeText('p', 'm5.history.bioRecentNote', {
      limit: M5_HISTORY_BIO_RECENT_DISPLAY_LIMIT,
    });
    note.className = 'field-hint';
    historyBiography.append(note);
    const events = m5BiographyCategoryEvents(biography, category, M5_HISTORY_BIO_RECENT_DISPLAY_LIMIT);
    if (events.length === 0) {
      historyBiography.append(makeText('p', 'm5.history.bioNoRecent'));
      return;
    }
    const list = el('ol');
    list.className = 'm5-list m5-history-biography-events';
    const names = naming();
    for (const event of events) {
      const li = el('li');
      li.textContent = m5EventLine(event, names);
      li.dataset.eventType = event.type;
      list.append(li);
    }
    historyBiography.append(list);
  }

  function renderHistoryBiography(): void {
    historyBiography.replaceChildren();
    const biography = state.history.biography;
    if (biography === null) {
      historyBiography.append(makeText('p', 'm5.history.bioIdle'));
      return;
    }
    const inspector = state.history.biographyInspector;
    const counts = biography.eventCountsByType;
    const count = (type: string): number => counts[type] ?? 0;

    historyBiography.append(makeText('h3', 'm5.history.bioHeading'));
    historyBiography.append(makeText('p', 'm5.history.bioName', { name: biographyName(biography) }));
    historyBiography.append(makeText('p', 'm5.history.bioStatus', { status: m5StatusLabel(biography) }));
    historyBiography.append(makeText('p', 'm5.history.bioBirth', { month: biography.birthMonthIndex }));
    if (biography.deathMonthIndex !== null) {
      historyBiography.append(makeText('p', 'm5.history.bioDeath', { month: biography.deathMonthIndex }));
      historyBiography.append(makeText('p', 'm5.history.bioDeathCause', {
        cause: m5DeathCauseLabel(biography.deathCause),
      }));
    }

    historyBiography.append(makeText('h3', 'm5.history.bioArchiveHeading'));
    historyBiography.append(makeText('p', 'm5.history.bioArchiveLine', {
      events: biography.archiveEventCount,
      complete: biography.archive.completeHistoryEventCount,
      rolling: biography.archive.rollingWindowEventCount,
      outside: biography.archive.eventCountOutsideRollingWindow,
    }));
    historyBiography.append(makeText('p', 'm5.history.bioSequenceLine', {
      first: biography.firstEventSequence ?? '-',
      last: biography.lastEventSequence ?? '-',
      floor: biography.archive.archiveFloorSequence,
      head: biography.archive.headSequence,
    }));
    const categoryCounts = m5BiographyCategoryCounts(biography);
    if (categoryCounts.reconciles) {
      historyBiography.append(makeText('p', 'm5.history.bioReconcileLine', {
        classified: categoryCounts.classifiedCount,
        other: categoryCounts.otherCount,
        sum: categoryCounts.totalCount,
        events: categoryCounts.archiveEventCount,
      }));
    } else {
      const mismatch = makeText('p', 'm5.history.bioReconcileMismatch', {
        sum: categoryCounts.totalCount,
        events: categoryCounts.archiveEventCount,
      });
      mismatch.className = 'action-reason';
      historyBiography.append(mismatch);
    }

    historyBiography.append(makeText('h3', 'm5.history.bioParentageHeading'));
    if (biography.parentage !== null) {
      historyBiography.append(makeText('p', 'm5.history.bioParentageLine', {
        bio: joinCharacterNames(biography.parentage.biologicalParentIds),
        social: joinCharacterNames(biography.parentage.socialParentIds),
        month: biography.parentage.establishedMonthIndex,
      }));
    } else {
      historyBiography.append(makeText('p', 'm5.history.bioNoParentage'));
    }
    if (inspector !== null) {
      historyBiography.append(makeText('p', 'm5.history.bioChildrenLine', {
        names: joinCharacterNames(inspector.succession.children.map((child) => child.characterId)),
      }));
    }

    historyBiography.append(makeText('h3', 'm5.history.bioRelationshipsHeading'));
    historyBiography.append(makeText('p', 'm5.history.bioRelationshipsArchiveCount', {
      count: count('relationship_changed'),
    }));
    if (inspector !== null && inspector.relationships.length > 0) {
      for (const relationship of inspector.relationships) {
        const otherId = relationship.fromId === biography.characterId
          ? relationship.toId
          : relationship.fromId;
        historyBiography.append(makeText('p', 'm5.history.bioRelationshipLine', {
          name: m5CharacterNameById(state.roster, otherId),
          trust: relationship.trust,
          affection: relationship.affection,
          fear: relationship.fear,
          obligation: relationship.obligation,
          rivalry: relationship.rivalry,
          month: relationship.updatedMonthIndex,
        }));
      }
    } else {
      historyBiography.append(makeText('p', 'm5.history.bioRelationshipsNone'));
    }

    historyBiography.append(makeText('h3', 'm5.history.bioTrainingHeading'));
    historyBiography.append(makeText('p', 'm5.history.bioTrainingCounts', {
      training: count('training_started'),
      eduStart: count('education_started'),
      eduProgress: count('education_progressed'),
      eduDone: count('education_completed'),
      mentorSkipped: count('mentor_link_skipped'),
    }));
    if (inspector !== null) {
      let teachingShown = false;
      if (inspector.mentorLinks.teacherOf.length > 0) {
        teachingShown = true;
        historyBiography.append(makeText('p', 'm5.history.bioTeacherOf', {
          names: joinCharacterNames(inspector.mentorLinks.teacherOf.map((link) => link.learnerId)),
        }));
      }
      if (inspector.mentorLinks.learnerOf.length > 0) {
        teachingShown = true;
        historyBiography.append(makeText('p', 'm5.history.bioLearnerOf', {
          names: joinCharacterNames(inspector.mentorLinks.learnerOf.map((link) => link.teacherId)),
        }));
      }
      if (inspector.completedTeachings.taught.length > 0) {
        teachingShown = true;
        historyBiography.append(makeText('p', 'm5.history.bioTaught', {
          names: joinCharacterNames(inspector.completedTeachings.taught.map((entry) => entry.learnerId)),
        }));
      }
      if (inspector.completedTeachings.learned.length > 0) {
        teachingShown = true;
        historyBiography.append(makeText('p', 'm5.history.bioLearned', {
          names: joinCharacterNames(inspector.completedTeachings.learned.map((entry) => entry.teacherId)),
        }));
      }
      if (!teachingShown) historyBiography.append(makeText('p', 'm5.history.bioNoTeaching'));
    }
    appendBiographyCategoryRecent(biography, 'training');

    historyBiography.append(makeText('h3', 'm5.history.bioContractsHeading'));
    historyBiography.append(makeText('p', 'm5.history.bioContractCounts', {
      created: count('contract_created'),
      accepted: count('contract_accepted'),
      completed: count('contract_completed'),
      failed: count('contract_failed'),
      cancelled: count('contract_cancelled'),
      settled: count('contract_settled'),
      progressed: count('contract_delivery_progressed'),
    }));
    if (count('contract_created') + count('contract_accepted') + count('contract_completed')
      + count('contract_failed') + count('contract_cancelled') + count('contract_settled')
      + count('contract_delivery_progressed') === 0) {
      historyBiography.append(makeText('p', 'm5.history.bioNoContracts'));
    } else {
      appendBiographyCategoryRecent(biography, 'contracts');
    }

    historyBiography.append(makeText('h3', 'm5.history.bioCombatHeading'));
    const combatStarted = count('combat_encounter_started');
    const combatResolved = count('combat_encounter_resolved');
    const combatInjuries = count('combat_injury_applied');
    const combatCaptures = count('combat_capture_created');
    const combatAvoided = count('conflict_avoided');
    const combatTotal = M5_HISTORY_BIOGRAPHY_EVENT_TYPES.combat
      .reduce((sum, type) => sum + count(type), 0);
    const combatOther = Math.max(0, combatTotal - combatStarted - combatResolved
      - combatInjuries - combatCaptures - combatAvoided);
    historyBiography.append(makeText('p', 'm5.history.bioCombatCounts', {
      started: combatStarted,
      resolved: combatResolved,
      injuries: combatInjuries,
      captures: combatCaptures,
      avoided: combatAvoided,
      other: combatOther,
    }));
    if (combatTotal === 0) {
      historyBiography.append(makeText('p', 'm5.history.bioNoCombat'));
    } else {
      appendBiographyCategoryRecent(biography, 'combat');
    }

    historyBiography.append(makeText('h3', 'm5.history.bioClanHeading'));
    const clanName = biography.clanId === null
      ? localizeM5Text('m5.character.none')
      : m5ClanDisplayName(state.clanView, biography.clanId);
    const leaderOf = biography.clanLeaderOf.length === 0
      ? localizeM5Text('m5.character.none')
      : biography.clanLeaderOf
        .map((clanId) => m5ClanDisplayName(state.clanView, clanId))
        .join(localizeM5Text('m5.text.listSeparator'));
    historyBiography.append(makeText('p', 'm5.history.bioClanLine', {
      clan: clanName,
      leaderOf,
      leadership: count('clan_leader_changed'),
    }));
    if (biography.clanId === null && biography.clanLeaderOf.length === 0) {
      historyBiography.append(makeText('p', 'm5.history.bioNoClan'));
    }
    if (count('clan_leader_changed') > 0) appendBiographyCategoryRecent(biography, 'clan');

    historyBiography.append(makeText('h3', 'm5.history.bioSuccessionHeading'));
    const controlledLabel = inspector?.succession.controlled === true
      ? localizeM5Text('m5.history.bioControlledYes')
      : localizeM5Text('m5.history.bioControlledNo');
    historyBiography.append(makeText('p', 'm5.history.bioSuccessionLine', {
      controlled: controlledLabel,
      born: count('character_born'),
      died: count('character_died'),
      control: count('controlled_character_changed'),
      focus: count('legacy_focus_changed'),
    }));
    const successionTotal = count('character_born') + count('character_died')
      + count('controlled_character_changed') + count('legacy_focus_changed')
      + count('parentage_established') + count('character_initialized');
    if (successionTotal > 0) appendBiographyCategoryRecent(biography, 'succession');
  }

  function renderHistory(): void {
    const history = state.history;
    const summary = state.summary;
    const page = history.page;
    const roster = state.roster;

    setText(historyOpenButton, page === null ? 'm5.history.open' : 'm5.history.refresh');
    historyOpenButton.disabled = history.loading;
    historyApplyButton.disabled = history.loading;
    historyResetButton.disabled = history.loading;
    historyTypeSelect.disabled = history.loading;
    historyCharacterSelect.disabled = history.loading;
    historyMonthFromInput.disabled = history.loading;
    historyMonthToInput.disabled = history.loading;
    historyNewerButton.disabled = history.loading;
    historyOlderButton.disabled = history.loading;
    historyBioSelect.disabled = history.bioLoading;
    historyBioOpenButton.disabled = history.bioLoading;

    const typeOptions: OptionSpec[] = [
      { value: '', label: localizeM5Text('m5.history.allTypes') },
      ...M5_HISTORY_EVENT_TYPES.map((type) => ({ value: type, label: localizeEventType(type) })),
    ];
    setOptions(historyTypeSelect, typeOptions);
    historyTypeSelect.value = history.filters.eventType;

    const characterOptions: OptionSpec[] = [
      { value: '', label: localizeM5Text('m5.history.allCharacters') },
      ...(roster?.characters ?? []).map((entry) => ({
        value: entry.characterId,
        label: m5CharacterName(entry),
      })),
    ];
    if (history.filters.participantId.length > 0
      && !characterOptions.some((option) => option.value === history.filters.participantId)) {
      characterOptions.push({
        value: history.filters.participantId,
        label: m5CharacterNameById(roster, history.filters.participantId),
      });
    }
    setOptions(historyCharacterSelect, characterOptions);
    historyCharacterSelect.value = history.filters.participantId;

    historyMonthFromInput.value = history.filters.monthFrom;
    historyMonthToInput.value = history.filters.monthTo;

    if (history.bioCharacterId.length === 0) {
      history.bioCharacterId = summary?.controlledCharacterId
        ?? roster?.characters[0]?.characterId
        ?? '';
    }
    const bioOptions: OptionSpec[] = (roster?.characters ?? []).map((entry) => ({
      value: entry.characterId,
      label: m5CharacterName(entry),
    }));
    if (history.bioCharacterId.length > 0 && !bioOptions.some((option) => option.value === history.bioCharacterId)) {
      bioOptions.push({
        value: history.bioCharacterId,
        label: m5CharacterNameById(roster, history.bioCharacterId),
      });
    }
    setOptions(historyBioSelect, bioOptions);
    historyBioSelect.value = history.bioCharacterId;

    if (page !== null) {
      const unavailable = summary?.archive.legacyEventsUnavailable ?? Math.max(0, page.archiveFloorSequence - 1);
      historyMeta.textContent = localizeM5Text('m5.history.archiveMeta', {
        total: page.totalArchiveEvents,
        floor: page.archiveFloorSequence,
        head: page.headSequence,
        rolling: page.rollingWindowEventCount,
        unavailable,
      });
      historyMeta.dataset.total = String(page.totalArchiveEvents);
      historyMeta.dataset.floor = String(page.archiveFloorSequence);
      historyMeta.dataset.head = String(page.headSequence);
      historyMeta.dataset.unavailable = String(unavailable);
    } else if (summary !== null) {
      const archive = summary.archive;
      const total = Math.max(0, archive.headSequence - archive.archiveFloorSequence + 1);
      historyMeta.textContent = localizeM5Text('m5.history.archiveMeta', {
        total,
        floor: archive.archiveFloorSequence,
        head: archive.headSequence,
        rolling: archive.rollingWindowEventCount,
        unavailable: archive.legacyEventsUnavailable,
      });
      historyMeta.dataset.total = String(total);
      historyMeta.dataset.floor = String(archive.archiveFloorSequence);
      historyMeta.dataset.head = String(archive.headSequence);
      historyMeta.dataset.unavailable = String(archive.legacyEventsUnavailable);
    } else {
      historyMeta.textContent = localizeM5Text('m5.history.metaUnavailable');
    }

    const unavailableCount = summary?.archive.legacyEventsUnavailable
      ?? (page !== null ? Math.max(0, page.archiveFloorSequence - 1) : 0);
    if (unavailableCount > 0) {
      historyIncomplete.textContent = localizeM5Text('m5.history.archiveIncomplete', { count: unavailableCount });
      historyIncomplete.dataset.state = 'incomplete';
    } else {
      historyIncomplete.textContent = localizeM5Text('m5.history.archiveComplete');
      historyIncomplete.dataset.state = 'complete';
    }

    if (page !== null && summary !== null && page.revision !== summary.revision) {
      historyStale.textContent = localizeM5Text('m5.history.stale', {
        archiveRevision: page.revision,
        worldRevision: summary.revision,
      });
    } else {
      historyStale.textContent = '';
    }

    historyStatus.textContent = `${statusPrefix(history.status.tone)}${history.status.text}`;
    historyStatus.dataset.tone = history.status.tone;
    historyBioStatus.textContent = `${statusPrefix(history.bioStatus.tone)}${history.bioStatus.text}`;
    historyBioStatus.dataset.tone = history.bioStatus.tone;

    historyBody.replaceChildren();
    if (page !== null) {
      if (page.events.length === 0) {
        const row = el('tr');
        const cell = el('td');
        cell.setAttribute('colspan', '4');
        cell.dataset.testid = 'm5-history-empty';
        cell.textContent = localizeM5Text('m5.history.noEvents');
        row.append(cell);
        historyBody.append(row);
      } else {
        const knownIds = new Set((roster?.characters ?? []).map((entry) => entry.characterId));
        const names = naming();
        for (const event of m5HistoryNewestFirst(page.events)) {
          const row = el('tr');
          row.dataset.eventType = event.type;
          row.dataset.sequence = String(event.sequence);
          const sequenceCell = el('td');
          sequenceCell.textContent = String(event.sequence);
          const monthCell = el('td');
          monthCell.textContent = localizeM5Text('m5.world.monthIndexValue', { monthIndex: event.monthIndex });
          const eventCell = el('td');
          const detail = m5DescribeEvent(event, names);
          eventCell.textContent = localizeM5Text(
            detail.length > 0 ? 'm5.history.eventCell' : 'm5.history.eventCellPlain',
            { type: m5EventTypeLabel(event), detail },
          );
          const participantsCell = el('td');
          const participantIds = m5EventCharacterParticipantIds(event, knownIds);
          if (participantIds.length === 0) {
            participantsCell.textContent = localizeM5Text('m5.history.participantsNone');
          } else {
            participantIds.forEach((participantId, index) => {
              if (index > 0) participantsCell.append(localizeM5Text('m5.text.listSeparator'));
              const name = m5CharacterNameById(roster, participantId);
              const button = el('button');
              button.type = 'button';
              button.className = 'm5-history-participant-button';
              button.dataset.testid = `m5-history-participant-${event.sequence}-${participantId}`;
              button.textContent = name;
              button.setAttribute('aria-label', localizeM5Text('m5.history.participantButtonLabel', { name }));
              button.addEventListener('click', () => { void openBiography(participantId); });
              participantsCell.append(button);
            });
          }
          row.append(sequenceCell, monthCell, eventCell, participantsCell);
          historyBody.append(row);
        }
      }
    }

    if (page !== null) {
      const pages = m5HistoryDisplayPageCount(page.matchedEventCount, M5_HISTORY_PAGE_SIZE);
      historyPageLabel.textContent = localizeM5Text('m5.history.pagination', {
        page: history.displayPage + 1,
        pages,
        matched: page.matchedEventCount,
        total: page.totalArchiveEvents,
      });
      historyNewerButton.disabled = history.loading || history.displayPage <= 0;
      historyOlderButton.disabled = history.loading || history.displayPage >= pages - 1;
    } else {
      historyPageLabel.textContent = '';
      historyNewerButton.disabled = true;
      historyOlderButton.disabled = true;
    }

    renderHistoryBiography();
  }

  async function loadHistoryPage(displayPageInput: number): Promise<void> {
    if (state.history.loading) return;
    const filterSnapshot = state.history.filters;
    const validation = m5ParseHistoryFilters(filterSnapshot);
    if (!validation.ok) {
      state.history.status = { tone: 'bad', text: localizeM5Text(validation.reasonKey) };
      renderHistory();
      return;
    }
    state.history.loading = true;
    state.history.status = { tone: 'idle', text: localizeM5Text('m5.history.loading') };
    renderHistory();
    try {
      const first = await queryArchiveHistoryPage(validation.filters, 0, M5_HISTORY_PAGE_SIZE);
      const pages = m5HistoryDisplayPageCount(first.matchedEventCount, M5_HISTORY_PAGE_SIZE);
      const displayPage = Math.max(0, Math.min(displayPageInput, pages - 1));
      const targetIndex = m5HistoryPageIndexForDisplay(first.matchedEventCount, M5_HISTORY_PAGE_SIZE, displayPage);
      const page = targetIndex === 0
        ? first
        : await queryArchiveHistoryPage(validation.filters, targetIndex, M5_HISTORY_PAGE_SIZE);
      state.history.page = page;
      state.history.displayPage = displayPage;
      state.history.pageCount = pages;
      state.history.opened = true;
      state.history.status = {
        tone: 'good',
        text: localizeM5Text('m5.history.loaded', {
          matched: page.matchedEventCount,
          total: page.totalArchiveEvents,
        }),
      };
    } catch (error) {
      state.history.status = {
        tone: 'bad',
        text: localizeM5Text('m5.history.failed', { message: m5ErrorMessage(error) }),
      };
    } finally {
      state.history.loading = false;
      renderHistory();
    }
  }

  async function openBiography(characterIdInput?: string): Promise<void> {
    const characterId = (characterIdInput ?? state.history.bioCharacterId).trim();
    if (characterId.length === 0 || state.history.bioLoading) return;
    state.history.bioCharacterId = characterId;
    state.history.bioLoading = true;
    state.history.bioStatus = { tone: 'idle', text: localizeM5Text('m5.history.bioLoading') };
    renderHistory();
    try {
      const result = await client.query({
        kind: 'character_biography',
        payload: { characterId, limit: M5_HISTORY_BIO_EVENT_LIMIT },
      });
      if (result.kind !== 'character_biography') throw new Error(localizeM5Text('m5.error.generic'));
      if ('error' in result.value) throw new Error(localizeM5Text('m5.history.bioNotFound'));
      const biography = result.value;
      let inspector: M5CharacterInspector | null = null;
      try {
        inspector = await queryInspector(characterId);
      } catch {
        inspector = null;
      }
      state.history.biography = biography;
      state.history.biographyInspector = inspector;
      state.history.bioStatus = {
        tone: 'good',
        text: localizeM5Text('m5.history.bioLoaded', {
          name: biographyName(biography),
          count: biography.archiveEventCount,
        }),
      };
    } catch (error) {
      state.history.biography = null;
      state.history.biographyInspector = null;
      state.history.bioStatus = {
        tone: 'bad',
        text: localizeM5Text('m5.history.bioFailed', { message: m5ErrorMessage(error) }),
      };
    } finally {
      state.history.bioLoading = false;
      renderHistory();
    }
  }

  function renderAll(): void {
    renderLockState();
    renderWorldFacts();
    renderContentSummary();
    renderWorldButtons();
    renderStoredWorlds();
    renderProvinces();
    renderAdvance();
    renderCharacter();
    renderActions();
    renderClans();
    renderSandbox();
    renderEvents();
    renderHistory();
    renderStatus();
  }

  /* --------------------------------------------------------------------- */
  /* Actions                                                               */
  /* --------------------------------------------------------------------- */

  async function executePlayerCommand(
    kind: string,
    build: (commandId: string, revision: number, actorId: string) => NonNullable<ReturnType<typeof buildM5TrainingCommand>>,
    statusFor: (result: Exclude<M5CommandResult, { status: 'rejected' } | { status: 'duplicate' }>) => {
      readonly tone: Tone;
      readonly key: M5UiTextKey;
      readonly params?: Readonly<Record<string, string | number>>;
    },
  ): Promise<void> {
    if (!writeGuard()) return;
    if (interactionGated()) return;
    const summary = state.summary;
    const actorId = summary?.controlledCharacterId ?? null;
    if (!summary || actorId === null) return;
    state.busy = true;
    renderAll();
    try {
      state.commandSequence += 1;
      const commandId = m5CommandId(summary.worldId, summary.revision, kind, state.commandSequence);
      const command = build(commandId, summary.revision, actorId);
      const result = await client.command(command);
      if (result.status === 'rejected') {
        setStatus('bad', 'm5.status.commandRejected', { reason: localizeRejection(result.code) });
      } else if (result.status === 'duplicate') {
        setStatus('warn', 'm5.status.commandDuplicate');
      } else {
        const outcome = statusFor(result);
        setStatus(outcome.tone, outcome.key, outcome.params);
      }
    } catch (error) {
      setStatus('bad', 'm5.status.actionFailed', { message: m5ErrorMessage(error) });
    } finally {
      state.busy = false;
      await refresh();
    }
  }

  async function train(): Promise<void> {
    const availability = actionGate(m5TrainingAvailability(state.summary, state.selectTrainSkill));
    if (!availability.enabled) {
      setStatusMessage('warn', availability.reason);
      return;
    }
    const skillId = state.selectTrainSkill;
    await executePlayerCommand(
      'start_training',
      (commandId, revision, actorId) => buildM5TrainingCommand({
        commandId, actorId, expectedRevision: revision, skillId,
      }),
      () => ({ tone: 'good', key: 'm5.status.trainStarted', params: { skill: m5SkillName(skillId) } }),
    );
  }

  async function travel(): Promise<void> {
    const availability = actionGate(m5TravelAvailability(state.summary, state.selectTravel));
    if (!availability.enabled) {
      setStatusMessage('warn', availability.reason);
      return;
    }
    const destinationProvinceId = state.selectTravel;
    await executePlayerCommand(
      'start_free_travel',
      (commandId, revision, actorId) => buildM5FreeTravelCommand({
        commandId, actorId, expectedRevision: revision, destinationProvinceId,
      }),
      () => ({
        tone: 'good',
        key: 'm5.status.travelStarted',
        params: { province: localizeProvinceId(destinationProvinceId) },
      }),
    );
  }

  async function avoidConflict(opponentCharacterId: string): Promise<void> {
    const availability = actionGate(m5AvoidAvailability(state.summary, state.roster, opponentCharacterId));
    if (!availability.enabled) {
      setStatusMessage('warn', availability.reason);
      return;
    }
    await executePlayerCommand(
      'avoid_conflict',
      (commandId, revision, actorId) => buildM5AvoidConflictCommand({
        commandId, actorId, expectedRevision: revision, opponentCharacterId,
      }),
      () => ({
        tone: 'good',
        key: 'm5.status.avoided',
        params: { opponent: m5CharacterNameById(state.roster, opponentCharacterId) },
      }),
    );
  }

  async function acceptContract(): Promise<void> {
    const contracts = m5ContractsFromEvents(state.contractEvents);
    const openContracts = contracts.filter((contract) => contract.status === 'open');
    if (openContracts.length === 0) {
      setStatusMessage('warn', localizeM5Text('m5.reason.noContract'));
      return;
    }
    const contractId = state.selectContract;
    const contract = openContracts.find((candidate) => candidate.contractId === contractId) ?? null;
    const availability = actionGate(m5ContractAcceptAvailability(state.summary, contract));
    if (!availability.enabled) {
      setStatusMessage('warn', availability.reason);
      return;
    }
    await executePlayerCommand(
      'accept_contract',
      (commandId, revision, actorId) => buildM5AcceptContractCommand({
        commandId, actorId, expectedRevision: revision, contractId,
      }),
      () => ({ tone: 'good', key: 'm5.status.contractAccepted', params: {
        objective: contract === null ? '' : m5ContractObjectiveLabel(contract),
      } }),
    );
  }

  async function startCombat(): Promise<void> {
    const actor = controlledActor();
    const fight = state.fight;
    const availability = actionGate(m5FightAvailability({
      summary: state.summary,
      roster: state.roster,
      allyIds: fight.allyIds,
      opponentIds: fight.opponentIds,
      mode: fight.mode,
      objectiveKind: fight.objective,
      targetId: fight.targetId,
    }));
    if (!availability.enabled || actor === null) {
      if (!availability.enabled) setStatusMessage('warn', availability.reason);
      return;
    }
    const condition: M4CombatOrderCondition = fight.conditionKind === 'energy_below' || fight.conditionKind === 'vitality_below'
      ? { kind: fight.conditionKind, thresholdBP: Number(fight.threshold) }
      : { kind: fight.conditionKind };
    const objective = fight.objective === 'defeat'
      ? { kind: 'defeat' as const }
      : { kind: fight.objective, characterId: fight.targetId };
    const allyIds = [...fight.allyIds];
    const opponentIds = [...fight.opponentIds];
    const mode = fight.mode;
    const actionId = fight.actionId;
    const locationId = actor.locationId;
    await executePlayerCommand(
      'start_combat',
      (commandId, revision, actorIdValue) => buildM5CombatCommand({
        commandId,
        actorId: actorIdValue,
        expectedRevision: revision,
        locationId,
        allyIds,
        opponentIds,
        mode,
        objective,
        rule: { condition, actionId },
      }),
      (result): {
        readonly tone: Tone;
        readonly key: M5UiTextKey;
        readonly params?: Readonly<Record<string, string | number>>;
      } => result.status === 'interrupted'
        ? {
          tone: 'warn',
          key: 'm5.status.combatPaused',
          params: { reason: m5PauseReasonLabel(result.pauseReason) },
        }
        : {
          tone: 'good',
          key: 'm5.status.combatCommitted',
          params: { events: result.events.length },
        },
    );
  }

  async function teach(): Promise<void> {
    const summary = state.summary;
    const actorId = summary?.controlledCharacterId ?? null;
    const mode = state.selectTeachMode;
    const otherId = state.selectTeachOther;
    const skillId = state.selectTeachSkill;
    const availability = actionGate(m5TeachAvailability({
      mode,
      summary,
      roster: state.roster,
      controlledInspector: state.inspector,
      otherInspector: state.otherInspector,
      otherCharacterId: otherId,
      skillId,
    }));
    if (!availability.enabled || actorId === null || summary === null) {
      if (!availability.enabled) setStatusMessage('warn', availability.reason);
      return;
    }
    const teacherId = mode === 'teacher' ? actorId : otherId;
    const learnerId = mode === 'teacher' ? otherId : actorId;
    await executePlayerCommand(
      'start_teaching',
      (commandId, revision, actorIdValue) => buildM5TeachingCommand({
        commandId, actorId: actorIdValue, expectedRevision: revision, teacherId, learnerId, skillId,
      }),
      () => ({
        tone: 'good',
        key: 'm5.status.teachingStarted',
        params: {
          teacher: m5CharacterNameById(state.roster, teacherId),
          learner: m5CharacterNameById(state.roster, learnerId),
          skill: m5SkillName(skillId),
        },
      }),
    );
  }

  async function applySandbox(): Promise<void> {
    const summary = state.summary;
    const actorId = summary?.controlledCharacterId ?? null;
    const requestedBp = Number(state.sandboxInput);
    const availability = actionGate(m5SandboxAvailability(summary, requestedBp));
    if (!availability.enabled || summary === null || actorId === null) {
      if (!availability.enabled) setStatusMessage('warn', availability.reason);
      return;
    }
    const before = summary.sandbox.lifespanScaleBp;
    await executePlayerCommand(
      'set_sandbox_settings',
      (commandId, revision, actorIdValue) => buildM5SandboxCommand({
        commandId, actorId: actorIdValue, expectedRevision: revision, lifespanScaleBp: requestedBp,
      }),
      () => {
        state.sandboxInput = String(requestedBp);
        return {
          tone: 'good',
          key: 'm5.status.sandboxChanged',
          params: { before, after: requestedBp },
        };
      },
    );
  }

  async function runAdvance(
    command: M5AdvanceCommand,
    options: { readonly clearPausedBefore: boolean },
  ): Promise<void> {
    if (!writeGuard()) return;
    if (interactionGated()) return;
    const summary = state.summary;
    if (summary === null) return;
    if (options.clearPausedBefore) state.paused = null;
    state.advancing = true;
    state.activeAdvance = { commandId: command.commandId, actorId: command.actorId, months: command.payload.months };
    state.progress = {
      completedMonths: 0,
      totalMonths: command.payload.months,
      revision: summary.revision,
      monthIndex: summary.monthIndex,
    };
    setStatus('idle', 'm5.status.advanceStarted', { months: command.payload.months });
    renderAll();

    const onProgress = (progress: M5AdvanceProgress): void => {
      state.progress = progress;
      renderAdvance();
    };

    try {
      const result = await client.advance(command, onProgress);
      state.advancing = false;
      state.activeAdvance = null;
      const total = command.payload.months;
      if (result.status === 'rejected') {
        setStatus('bad', 'm5.status.advanceRejected', { reason: localizeRejection(result.code) });
      } else if (result.status === 'duplicate') {
        state.paused = null;
        setStatus('warn', 'm5.status.commandDuplicate');
      } else if (result.status === 'cancelled') {
        state.paused = {
          commandId: command.commandId,
          actorId: command.actorId,
          monthsRequested: result.monthsRequested,
          monthsCompleted: result.monthsCompleted,
          pauseReason: null,
        };
        setStatus('warn', 'm5.status.advanceCancelled', {
          total: result.monthsRequested,
          completed: result.monthsCompleted,
        });
      } else if (result.status === 'interrupted') {
        const completed = state.progress?.completedMonths ?? 1;
        state.paused = {
          commandId: command.commandId,
          actorId: command.actorId,
          monthsRequested: total,
          monthsCompleted: completed,
          pauseReason: result.pauseReason,
        };
        setStatus('warn', 'm5.status.advancePaused', {
          reason: m5PauseReasonLabel(result.pauseReason),
          completed,
          total,
        });
      } else {
        state.paused = null;
        setStatus('good', 'm5.status.advanceDone', { months: total });
      }
    } catch (error) {
      state.advancing = false;
      state.activeAdvance = null;
      setStatus('bad', 'm5.status.actionFailed', { message: m5ErrorMessage(error) });
    }
    await refresh();
  }

  async function startAdvance(): Promise<void> {
    const availability = actionGate(m5AdvanceAvailability(state.summary, state.advancing, state.busy));
    if (!availability.enabled) {
      setStatusMessage('warn', availability.reason);
      return;
    }
    const summary = state.summary;
    const actorId = summary?.controlledCharacterId ?? null;
    if (summary === null || actorId === null) return;
    state.commandSequence += 1;
    const commandId = m5CommandId(summary.worldId, summary.revision, 'advance', state.commandSequence);
    const command = buildM5AdvanceCommand({
      commandId,
      actorId,
      expectedRevision: summary.revision,
      months: state.selectAdvanceMonths,
      interruptionPolicy: 'important-events',
    });
    await runAdvance(command, { clearPausedBefore: true });
  }

  async function resumeAdvance(): Promise<void> {
    if (!writeGuard()) return;
    const availability = m5ResumeAvailability(state.paused, state.summary, state.advancing, state.busy);
    if (!availability.enabled) {
      setStatusMessage('warn', availability.reason);
      return;
    }
    const paused = state.paused;
    const summary = state.summary;
    const currentActorId = summary?.controlledCharacterId ?? null;
    if (paused === null || summary === null || currentActorId === null) return;
    const remaining = paused.monthsRequested - paused.monthsCompleted;
    if (remaining <= 0) return;
    if (currentActorId === paused.actorId) {
      const command = buildM5AdvanceCommand({
        commandId: paused.commandId,
        actorId: paused.actorId,
        expectedRevision: summary.revision,
        months: paused.monthsRequested,
        interruptionPolicy: 'important-events',
      });
      state.progress = {
        completedMonths: paused.monthsCompleted,
        totalMonths: paused.monthsRequested,
        revision: summary.revision,
        monthIndex: summary.monthIndex,
      };
      await runAdvance(command, { clearPausedBefore: false });
    } else {
      state.commandSequence += 1;
      const commandId = m5CommandId(summary.worldId, summary.revision, 'advance-resume', state.commandSequence);
      const command = buildM5AdvanceCommand({
        commandId,
        actorId: currentActorId,
        expectedRevision: summary.revision,
        months: remaining,
        interruptionPolicy: 'important-events',
      });
      state.progress = null;
      await runAdvance(command, { clearPausedBefore: false });
    }
  }

  async function cancelAdvance(): Promise<void> {
    const active = state.activeAdvance;
    if (!state.advancing || active === null) {
      setStatusMessage('warn', localizeM5Text('m5.reason.cancelNotRunning'));
      return;
    }
    setStatus('warn', 'm5.status.advanceCancelRequested');
    try {
      await client.cancel(active.commandId);
    } catch (error) {
      setStatus('bad', 'm5.status.actionFailed', { message: m5ErrorMessage(error) });
    }
  }

  async function saveWorld(): Promise<void> {
    if (!writeGuard()) return;
    if (interactionGated()) return;
    state.busy = true;
    setStatus('idle', 'm5.status.saving');
    renderAll();
    let outcome: M5SaveOutcome | null = null;
    try {
      outcome = await client.save();
    } catch (error) {
      setStatus('bad', 'm5.status.saveFailed', { message: m5ErrorMessage(error) });
    } finally {
      state.busy = false;
      await refresh();
    }
    if (outcome !== null) {
      setStatus('good', outcome.checkpointCreated ? 'm5.status.savedCheckpoint' : 'm5.status.saved', {
        revision: outcome.revision,
      });
    }
  }

  function offerDownload(filename: string, text: string): void {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof Blob === 'undefined') return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = el('a');
    link.href = url;
    link.download = filename;
    if (typeof link.click === 'function') link.click();
    URL.revokeObjectURL(url);
  }

  async function exportWorld(): Promise<void> {
    const summary = state.summary;
    if (summary === null || interactionGated()) return;
    state.busy = true;
    setStatus('idle', 'm5.status.exporting');
    renderAll();
    try {
      const text = await client.exportPortable(summary.worldId);
      offerDownload(`${summary.worldId}.json`, text);
      const bytes = new TextEncoder().encode(text).byteLength;
      setStatus('good', 'm5.status.exported', { bytes });
    } catch (error) {
      setStatus('bad', 'm5.status.exportFailed', { message: m5ErrorMessage(error) });
    } finally {
      state.busy = false;
      renderAll();
    }
  }

  async function importWorld(text: string): Promise<void> {
    if (!writeGuard()) return;
    if (interactionGated()) return;
    state.busy = true;
    setStatus('idle', 'm5.status.importing');
    renderAll();
    try {
      const imported = await client.importPortable(text);
      try {
        state.lockState = await worldLock.acquire(imported.worldId);
      } catch {
        state.lockState = 'unavailable';
      }
      state.paused = null;
      state.progress = null;
      state.activeAdvance = null;
      state.lastControlledCharacterId = null;
      state.selectTeachOther = '';
      state.otherInspector = null;
      state.otherInspectorCharacterId = null;
      state.sandboxInput = '';
      state.selectContract = '';
      persistM5WorldId(imported.worldId);
      setStatus('good', 'm5.status.imported', { revision: imported.revision });
    } catch (error) {
      setStatus('bad', 'm5.status.importFailed', { message: m5ErrorMessage(error) });
    } finally {
      state.busy = false;
      await refresh();
    }
  }

  async function loadStoredWorld(worldId: string): Promise<void> {
    if (interactionGated()) return;
    const previousWorldId = state.summary?.worldId ?? state.initialWorldId;
    state.busy = true;
    renderAll();
    try {
      let nextLockState: WorldLockState;
      try {
        nextLockState = await worldLock.acquire(worldId);
      } catch {
        nextLockState = 'unavailable';
      }
      state.lockState = nextLockState;
      const loaded = await client.load(worldId);
      state.paused = null;
      state.progress = null;
      state.activeAdvance = null;
      state.lastControlledCharacterId = null;
      state.selectTeachOther = '';
      state.otherInspector = null;
      state.otherInspectorCharacterId = null;
      state.sandboxInput = '';
      state.selectContract = '';
      persistM5WorldId(loaded.worldId);
      setStatus('good', 'm5.status.worldOpened', { revision: loaded.revision });
    } catch (error) {
      if (worldId !== previousWorldId) {
        try {
          state.lockState = await worldLock.acquire(previousWorldId);
        } catch {
          state.lockState = 'unavailable';
        }
      }
      setStatus('bad', 'm5.status.loadWorldFailed', { message: m5ErrorMessage(error) });
    } finally {
      state.busy = false;
      await refresh();
    }
  }

  async function loadOtherInspectorAndRender(): Promise<void> {
    const otherId = state.selectTeachOther;
    if (otherId.length === 0) {
      state.otherInspector = null;
      state.otherInspectorCharacterId = null;
      renderActions();
      return;
    }
    if (state.otherInspectorCharacterId === otherId && state.otherInspector !== null) {
      renderActions();
      return;
    }
    state.otherInspector = null;
    state.otherInspectorCharacterId = null;
    renderActions();
    try {
      const inspector = await queryInspector(otherId);
      if (state.selectTeachOther !== otherId) return;
      state.otherInspector = inspector;
      state.otherInspectorCharacterId = inspector === null ? null : otherId;
    } catch {
      if (state.selectTeachOther !== otherId) return;
      state.otherInspector = null;
      state.otherInspectorCharacterId = null;
    }
    renderActions();
  }

  function onAllyChange(): void {
    if (interactionGated()) return;
    const actor = controlledActor();
    if (!actor) return;
    const chosen = allyField.values();
    state.fight.allyIds = [...new Set([actor.characterId, ...chosen])].slice(0, M4_MAX_TEAM_SIZE);
    const candidates = m5FightCandidates(state.roster, actor);
    const allySet = new Set(state.fight.allyIds);
    const opponentPool = candidates.filter((entry) => !allySet.has(entry.characterId)).map((entry) => entry.characterId);
    state.fight.opponentIds = state.fight.opponentIds.filter((id) => opponentPool.includes(id));
    if (state.fight.opponentIds.length === 0 && opponentPool.length > 0) state.fight.opponentIds = [opponentPool[0]!];
    if (state.fight.objective !== 'defeat') {
      const source = state.fight.objective === 'capture' ? state.fight.opponentIds : state.fight.allyIds;
      if (!source.includes(state.fight.targetId)) state.fight.targetId = source[0] ?? '';
    }
    renderActions();
  }

  function onOpponentChange(): void {
    if (interactionGated()) return;
    state.fight.opponentIds = opponentField.values().slice(0, M4_MAX_TEAM_SIZE);
    if (state.fight.objective !== 'defeat') {
      const source = state.fight.objective === 'capture' ? state.fight.opponentIds : state.fight.allyIds;
      if (!source.includes(state.fight.targetId)) state.fight.targetId = source[0] ?? '';
    }
    renderActions();
  }

  /* --------------------------------------------------------------------- */
  /* Event wiring                                                          */
  /* --------------------------------------------------------------------- */

  saveButton.addEventListener('click', () => { void saveWorld(); });
  exportButton.addEventListener('click', () => { void exportWorld(); });
  importButton.addEventListener('click', () => { importFile.click(); });
  importFile.addEventListener('change', () => {
    if (interactionGated()) return;
    if (!writeGuard()) {
      importFile.value = '';
      return;
    }
    const file = importFile.files?.[0] ?? null;
    if (file === null) {
      setStatus('warn', 'm5.status.noFile');
      return;
    }
    void (async () => {
      const text = await file.text();
      importFile.value = '';
      await importWorld(text);
    })();
  });
  backButton.addEventListener('click', () => {
    disposed = true;
    worldLock.release();
    onBack();
  });

  advanceMonthsSelect.addEventListener('change', () => {
    if (interactionGated()) return;
    const parsed = Number(advanceMonthsSelect.value);
    if ((M5_ADVANCE_MONTH_OPTIONS as readonly number[]).includes(parsed)) {
      state.selectAdvanceMonths = parsed;
    }
  });
  advanceButton.addEventListener('click', () => { void startAdvance(); });
  cancelButton.addEventListener('click', () => { void cancelAdvance(); });
  resumeButton.addEventListener('click', () => { void resumeAdvance(); });

  trainSelectField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    state.selectTrainSkill = trainSelectField.select.value;
    renderActions();
  });
  trainButton.addEventListener('click', () => { void train(); });

  travelSelectField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    state.selectTravel = travelSelectField.select.value;
    renderActions();
  });
  travelButton.addEventListener('click', () => { void travel(); });

  contractSelectField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    state.selectContract = contractSelectField.select.value;
    renderActions();
  });
  acceptButton.addEventListener('click', () => { void acceptContract(); });

  modeField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    state.fight.mode = modeField.select.value === 'hostile' ? 'hostile' : 'sparring';
    renderActions();
  });
  objectiveField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    const value = objectiveField.select.value;
    if (value === 'defeat' || value === 'escape' || value === 'capture' || value === 'protect') {
      state.fight.objective = value;
    }
    if (state.fight.objective === 'defeat') {
      state.fight.targetId = '';
    } else {
      const source = state.fight.objective === 'capture' ? state.fight.opponentIds : state.fight.allyIds;
      if (!source.includes(state.fight.targetId)) state.fight.targetId = source[0] ?? '';
    }
    renderActions();
  });
  targetField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    state.fight.targetId = targetField.select.value;
    renderActions();
  });
  conditionField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    const value = conditionField.select.value;
    const allowed: readonly FightState['conditionKind'][] = [
      'always', 'energy_below', 'vitality_below', 'ally_incapacitated', 'target_exposed', 'exit_open',
    ];
    if ((allowed as readonly string[]).includes(value)) state.fight.conditionKind = value as FightState['conditionKind'];
    renderActions();
  });
  thresholdInput.addEventListener('input', () => {
    if (interactionGated()) return;
    state.fight.threshold = thresholdInput.value;
  });
  actionField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    const value = actionField.select.value;
    if ((M4_COMBAT_ACTION_IDS as readonly string[]).includes(value)) {
      state.fight.actionId = value as FightState['actionId'];
    }
    renderActions();
  });
  fightButton.addEventListener('click', () => { void startCombat(); });

  teachModeField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    state.selectTeachMode = teachModeField.select.value === 'learner' ? 'learner' : 'teacher';
    renderActions();
  });
  teachOtherField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    state.selectTeachOther = teachOtherField.select.value;
    state.otherInspector = null;
    state.otherInspectorCharacterId = null;
    void loadOtherInspectorAndRender();
  });
  teachSkillField.select.addEventListener('change', () => {
    if (interactionGated()) return;
    state.selectTeachSkill = teachSkillField.select.value;
    renderActions();
  });
  teachButton.addEventListener('click', () => { void teach(); });

  sandboxInput.addEventListener('input', () => {
    if (interactionGated()) return;
    state.sandboxInput = sandboxInput.value;
    updateSandboxControls();
  });
  sandboxButton.addEventListener('click', () => { void applySandbox(); });

  historyOpenButton.addEventListener('click', () => {
    void loadHistoryPage(state.history.opened ? state.history.displayPage : 0);
  });
  historyNewerButton.addEventListener('click', () => {
    if (state.history.displayPage > 0) void loadHistoryPage(state.history.displayPage - 1);
  });
  historyOlderButton.addEventListener('click', () => {
    if (state.history.displayPage < state.history.pageCount - 1) {
      void loadHistoryPage(state.history.displayPage + 1);
    }
  });
  historyTypeSelect.addEventListener('change', () => {
    if (state.history.loading) return;
    state.history.filters = { ...state.history.filters, eventType: historyTypeSelect.value };
  });
  historyCharacterSelect.addEventListener('change', () => {
    if (state.history.loading) return;
    state.history.filters = { ...state.history.filters, participantId: historyCharacterSelect.value };
  });
  const onMonthFromChange = (): void => {
    if (state.history.loading) return;
    state.history.filters = { ...state.history.filters, monthFrom: historyMonthFromInput.value };
  };
  const onMonthToChange = (): void => {
    if (state.history.loading) return;
    state.history.filters = { ...state.history.filters, monthTo: historyMonthToInput.value };
  };
  historyMonthFromInput.addEventListener('change', onMonthFromChange);
  historyMonthFromInput.addEventListener('input', onMonthFromChange);
  historyMonthToInput.addEventListener('change', onMonthToChange);
  historyMonthToInput.addEventListener('input', onMonthToChange);
  historyApplyButton.addEventListener('click', () => { void loadHistoryPage(0); });
  historyResetButton.addEventListener('click', () => {
    if (state.history.loading) return;
    state.history.filters = m5EmptyHistoryFilters();
    void loadHistoryPage(0);
  });
  historyBioSelect.addEventListener('change', () => {
    if (state.history.bioLoading) return;
    state.history.bioCharacterId = historyBioSelect.value;
  });
  historyBioOpenButton.addEventListener('click', () => {
    void openBiography(historyBioSelect.value.length > 0 ? historyBioSelect.value : state.history.bioCharacterId);
  });

  renderAll();
  void refresh();
  const applyLockState = (lockState: WorldLockState): void => {
    if (disposed) {
      if (lockState === 'owned') worldLock.release();
      return;
    }
    state.lockState = lockState;
    renderAll();
  };
  void acquireRequest.then(
    (lockState) => { applyLockState(lockState); },
    () => { applyLockState('unavailable'); },
  );

  return () => {
    disposed = true;
    worldLock.release();
    root.replaceChildren();
  };
}
