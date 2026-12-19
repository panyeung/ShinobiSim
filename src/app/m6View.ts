import type { M6WorldState } from '../simulation/core/m6Types';
import {
  M6_ADVANCE_MONTH_OPTIONS,
  M6_TRAINING_SKILL_IDS,
  buildM6AdvanceCommand,
  buildM6DeclareWarCommand,
  buildM6FoundInstitutionCommand,
  buildM6FoundVillageCommand,
  buildM6FreeTravelCommand,
  buildM6ProposePeaceCommand,
  buildM6StartResearchCommand,
  buildM6TrainingCommand,
  m6ActiveAcademies,
  m6AdjacentProvinces,
  m6AdvanceAvailability,
  m6BlueprintChoices,
  m6BlueprintUpkeepText,
  m6CharacterDisplayName,
  m6CharacterInspector,
  m6CommandId,
  m6DeclareWarAvailability,
  m6EligibleGovernors,
  m6EventNamingFor,
  m6EventSummary,
  m6FetchViewData,
  m6FoundInstitutionAvailability,
  m6FoundVillageAvailability,
  m6ProposePeaceAvailability,
  m6RejectionText,
  m6ResearchableKnowledge,
  m6StartResearchAvailability,
  m6TrainingAvailability,
  m6TrainingSkillOptions,
  m6TravelAvailability,
  m6TravelDestinationOptions,
  m6WorldActionAvailability,
  type M6ActionFlags,
  type M6Availability,
  type M6ClientPort,
  type M6ViewData,
} from './m6App';
import {
  describeM6Error,
  localizeM6BlueprintName,
  localizeM6InstitutionName,
  localizeM6KnowledgeName,
  localizeM6NationName,
  localizeM6ProvinceId,
  localizeM6RoleSlot,
  localizeM6SettlementId,
  localizeM6Text,
  localizeM6WarName,
  type M6UiTextKey,
} from './m6Localization';

type Tone = 'idle' | 'good' | 'bad' | 'warn';

interface StatusState {
  tone: Tone;
  text: string;
}

interface OptionSpec {
  readonly value: string;
  readonly label: string;
}

interface ViewState {
  data: M6ViewData | null;
  status: StatusState;
  busy: boolean;
  advancing: boolean;
  refreshing: boolean;
  commandSequence: number;
  activeAdvanceId: string | null;
  selectAdvanceMonths: number;
  institutionBlueprint: Record<string, string>;
  researchAcademy: string;
  researchKnowledge: string;
  warTarget: string;
  villageParent: string;
  villageProvince: string;
  villageGovernor: string;
  characterId: string;
  travelDestination: string;
  trainingSkill: string;
  exportText: string;
  progressText: string;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  return document.createElement(tag);
}

function makeText(
  tag: 'p' | 'span' | 'li' | 'h1' | 'h2' | 'h3' | 'td' | 'th',
  key: M6UiTextKey,
  params?: Readonly<Record<string, string | number>>,
  testId?: string,
): HTMLElement {
  const element = el(tag);
  element.textContent = localizeM6Text(key, params);
  if (testId !== undefined) element.dataset.testid = testId;
  return element;
}

function makeButton(key: M6UiTextKey, testId: string): HTMLButtonElement {
  const button = el('button');
  button.type = 'button';
  button.dataset.testid = testId;
  button.textContent = localizeM6Text(key);
  return button;
}

function makeSelect(
  testId: string,
  options: readonly OptionSpec[],
  selected: string,
  onChange: (value: string) => void,
  dataset?: Readonly<Record<string, string>>,
): HTMLSelectElement {
  const select = el('select');
  select.dataset.testid = testId;
  if (dataset !== undefined) {
    for (const [key, value] of Object.entries(dataset)) select.dataset[key] = value;
  }
  const resolved = options.some((option) => option.value === selected)
    ? selected
    : options[0]?.value ?? '';
  for (const spec of options) {
    const option = el('option');
    option.value = spec.value;
    option.textContent = spec.label;
    option.selected = spec.value === resolved;
    select.append(option);
  }
  select.value = resolved;
  select.addEventListener('change', () => onChange(select.value));
  return select;
}

function field(labelKey: M6UiTextKey, control: HTMLElement): HTMLElement {
  const wrapper = el('label');
  wrapper.className = 'm6-field';
  const caption = el('span');
  caption.textContent = localizeM6Text(labelKey);
  wrapper.append(caption, control);
  return wrapper;
}

function domId(prefix: string, raw: string): string {
  return `${prefix}-${raw.replace(/[^A-Za-z0-9]+/g, '-')}`;
}

function pauseReasonText(reason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED'): string {
  return localizeM6Text(reason === 'CONTROLLED_CHARACTER_DIED'
    ? 'm6.advance.pauseControlledDied'
    : 'm6.advance.pauseFocusedDied');
}

function knowledgeStatusText(status: 'known' | 'unknown' | 'lost'): string {
  if (status === 'known') return localizeM6Text('m6.knowledge.statusKnown');
  if (status === 'lost') return localizeM6Text('m6.knowledge.statusLost');
  return localizeM6Text('m6.knowledge.statusUnknown');
}

function institutionStatusText(status: 'active' | 'declining'): string {
  return localizeM6Text(status === 'active' ? 'm6.institutions.statusActive' : 'm6.institutions.statusDeclining');
}

export function mountM6Playtest(
  root: HTMLElement,
  client: M6ClientPort,
  initialState: M6WorldState,
  onBack: () => void,
  onWorldActivated?: (worldId: string) => void,
): () => void {
  const state: ViewState = {
    data: null,
    status: { tone: 'idle', text: localizeM6Text('m6.status.loading') },
    busy: false,
    advancing: false,
    refreshing: false,
    commandSequence: 0,
    activeAdvanceId: null,
    selectAdvanceMonths: M6_ADVANCE_MONTH_OPTIONS[0],
    institutionBlueprint: {},
    researchAcademy: '',
    researchKnowledge: '',
    warTarget: '',
    villageParent: '',
    villageProvince: '',
    villageGovernor: '',
    characterId: initialState.politics.controlledCharacterId ?? '',
    travelDestination: '',
    trainingSkill: M6_TRAINING_SKILL_IDS[0],
    exportText: '',
    progressText: localizeM6Text('m6.advance.idle'),
  };
  let disposed = false;

  const flags = (): M6ActionFlags => ({
    busy: state.busy,
    advancing: state.advancing,
    refreshing: state.refreshing,
  });

  function declareTargetOptions(data: M6ViewData): readonly string[] {
    const actorId = data.state.politics.controlledCharacterId;
    const actorNationId = actorId === null
      ? null
      : data.nations.find((nation) => nation.rulerCharacterId === actorId)?.nationId ?? null;
    const excluded = data.nations
      .map((nation) => nation.nationId)
      .filter((nationId) => nationId !== actorNationId);
    return excluded.length > 0 ? excluded : data.nations.map((nation) => nation.nationId);
  }

  function provinceOptions(parentSettlementId: string, data: M6ViewData): readonly string[] {
    const parent = data.settlements.find((entry) => entry.settlementId === parentSettlementId);
    if (!parent) return [];
    return m6AdjacentProvinces(parent.provinceId).filter((provinceId) => provinceId !== parent.provinceId);
  }

  function governorOptions(data: M6ViewData, parentSettlementId: string, provinceId: string): readonly string[] {
    const eligible = m6EligibleGovernors(data, parentSettlementId, provinceId);
    if (eligible.length > 0) return eligible;
    return data.state.characters
      .filter((character) => character.status === 'living')
      .map((character) => character.characterId);
  }

  function normalizeSelections(): void {
    const data = state.data;
    if (!data) return;
    const choices = m6BlueprintChoices();
    const firstBlueprint = choices[0]?.blueprintId ?? '';
    for (const settlement of data.settlements) {
      const current = state.institutionBlueprint[settlement.settlementId];
      if (current === undefined || !choices.some((choice) => choice.blueprintId === current)) {
        state.institutionBlueprint[settlement.settlementId] = firstBlueprint;
      }
    }
    const academies = m6ActiveAcademies(data);
    if (!academies.some((academy) => academy.institutionId === state.researchAcademy)) {
      state.researchAcademy = academies[0]?.institutionId ?? '';
    }
    const researchable = m6ResearchableKnowledge(data);
    if (!researchable.some((entry) => entry.knowledgeId === state.researchKnowledge)) {
      state.researchKnowledge = researchable[0]?.knowledgeId ?? '';
    }
    const targets = declareTargetOptions(data);
    if (!targets.includes(state.warTarget)) state.warTarget = targets[0] ?? '';
    const settlementIds = data.settlements.map((settlement) => settlement.settlementId);
    if (!settlementIds.includes(state.villageParent)) state.villageParent = settlementIds[0] ?? '';
    const provinces = provinceOptions(state.villageParent, data);
    if (!provinces.includes(state.villageProvince)) state.villageProvince = provinces[0] ?? '';
    const governors = governorOptions(data, state.villageParent, state.villageProvince);
    if (!governors.includes(state.villageGovernor)) state.villageGovernor = governors[0] ?? '';
    const characterIds: readonly string[] = data.state.characters.map((character) => String(character.characterId));
    if (!characterIds.includes(state.characterId)) {
      state.characterId = data.state.politics.controlledCharacterId
        ?? data.state.characters.find((character) => character.status === 'living')?.characterId
        ?? characterIds[0]
        ?? '';
    }
    const destinationIds = m6TravelDestinationOptions().map((option) => option.value);
    if (!destinationIds.includes(state.travelDestination)) {
      const controlledId = data.state.politics.controlledCharacterId;
      const actorLocation = controlledId === null
        ? null
        : data.state.characters.find((character) => character.characterId === controlledId)?.locationId ?? null;
      state.travelDestination = destinationIds.find((provinceId) => provinceId !== actorLocation)
        ?? destinationIds[0]
        ?? '';
    }
    if (!(M6_TRAINING_SKILL_IDS as readonly string[]).includes(state.trainingSkill)) {
      state.trainingSkill = M6_TRAINING_SKILL_IDS[0];
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Skeleton                                                                */
  /* ----------------------------------------------------------------------- */

  const view = el('div');
  view.className = 'm6-view';
  view.dataset.testid = 'm6-view';

  const header = el('header');
  const title = makeText('h1', 'm6.title');
  const subtitle = makeText('p', 'm6.subtitle');
  subtitle.className = 'subtitle';
  const statusElement = el('p');
  statusElement.className = 'status m6-status';
  statusElement.dataset.testid = 'm6-status';
  statusElement.dataset.tone = 'idle';
  statusElement.setAttribute('role', 'status');
  statusElement.setAttribute('aria-live', 'polite');
  const backButton = makeButton('m6.back', 'm6-back');
  backButton.addEventListener('click', () => onBack());
  header.append(title, subtitle, statusElement, backButton);
  view.append(header);

  const makeSection = (testId: string, headingId: string, headingKey: M6UiTextKey): HTMLElement => {
    const section = el('section');
    section.className = 'card m6-panel';
    section.dataset.testid = testId;
    section.setAttribute('aria-labelledby', headingId);
    const heading = el('h2');
    heading.id = headingId;
    heading.textContent = localizeM6Text(headingKey);
    section.append(heading);
    return section;
  };

  const worldSection = makeSection('m6-world', 'm6-world-heading', 'm6.world.heading');
  const worldSummary = el('p');
  worldSummary.dataset.testid = 'm6-world-summary';
  const worldControlled = el('p');
  worldControlled.dataset.testid = 'm6-world-controlled';
  const advanceMonthsSelect = makeSelect(
    'm6-advance-months',
    M6_ADVANCE_MONTH_OPTIONS.map((months) => ({
      value: String(months),
      label: localizeM6Text('m6.advance.monthsOption', { months }),
    })),
    String(state.selectAdvanceMonths),
    (value) => {
      state.selectAdvanceMonths = Number(value) || M6_ADVANCE_MONTH_OPTIONS[0];
      render();
    },
  );
  const advanceButtons = el('div');
  advanceButtons.className = 'buttons';
  const advanceButton = makeButton('m6.advance.start', 'm6-advance');
  const cancelAdvanceButton = makeButton('m6.advance.cancel', 'm6-cancel-advance');
  advanceButtons.append(advanceButton, cancelAdvanceButton);
  const advanceReason = el('p');
  advanceReason.className = 'action-reason m6-reason';
  advanceReason.dataset.testid = 'm6-advance-reason';
  advanceReason.setAttribute('id', 'm6-advance-reason');
  advanceButton.setAttribute('aria-describedby', 'm6-advance-reason');
  const cancelAdvanceReason = el('p');
  cancelAdvanceReason.className = 'action-reason m6-reason';
  cancelAdvanceReason.dataset.testid = 'm6-cancel-advance-reason';
  cancelAdvanceReason.setAttribute('id', 'm6-cancel-advance-reason');
  cancelAdvanceButton.setAttribute('aria-describedby', 'm6-cancel-advance-reason');
  const advanceProgress = el('p');
  advanceProgress.dataset.testid = 'm6-advance-progress';
  advanceProgress.setAttribute('aria-live', 'polite');
  const advancePolicy = makeText('p', 'm6.advance.policy', undefined, 'm6-advance-policy');
  advancePolicy.className = 'm6-table-label';
  worldSection.append(
    worldSummary,
    worldControlled,
    field('m6.advance.monthsLabel', advanceMonthsSelect),
    advanceButtons,
    advanceReason,
    cancelAdvanceReason,
    advanceProgress,
    advancePolicy,
  );

  const layout = el('div');
  layout.className = 'm6-layout';
  layout.dataset.testid = 'm6-layout';
  const columnLeft = el('div');
  columnLeft.className = 'm6-column';
  const columnRight = el('div');
  columnRight.className = 'm6-column';
  layout.append(columnLeft, columnRight);

  const nationsSection = makeSection('m6-nations', 'm6-nations-heading', 'm6.section.nations');
  const nationsList = el('ul');
  nationsList.className = 'm6-list';
  nationsList.dataset.testid = 'm6-nations-list';
  nationsSection.append(nationsList);

  const institutionsSection = makeSection('m6-institutions', 'm6-institutions-heading', 'm6.section.institutions');
  const institutionsList = el('div');
  institutionsList.dataset.testid = 'm6-institutions-list';
  institutionsSection.append(institutionsList);

  const knowledgeSection = makeSection('m6-knowledge', 'm6-knowledge-heading', 'm6.section.knowledge');
  const knowledgeTableLabelId = 'm6-table-label';
  const knowledgeTableLabel = makeText('p', 'm6.knowledge.tableLabel', undefined, 'm6-table-label');
  knowledgeTableLabel.id = knowledgeTableLabelId;
  knowledgeTableLabel.className = 'm6-table-label';
  const knowledgeScroll = el('div');
  knowledgeScroll.className = 'm6-table-scroll';
  knowledgeScroll.dataset.testid = 'm6-knowledge-scroll';
  knowledgeScroll.tabIndex = 0;
  knowledgeScroll.setAttribute('role', 'region');
  knowledgeScroll.setAttribute('aria-label', localizeM6Text('m6.knowledge.tableLabel'));
  const knowledgeTable = el('table');
  knowledgeTable.className = 'm6-table';
  knowledgeTable.dataset.testid = 'm6-knowledge-table';
  const knowledgeHead = el('thead');
  const knowledgeHeadRow = el('tr');
  for (const key of ['m6.knowledge.columnName', 'm6.knowledge.columnStatus', 'm6.knowledge.columnCarriers', 'm6.knowledge.columnArchived'] as const) {
    knowledgeHeadRow.append(makeText('th', key));
  }
  knowledgeHead.append(knowledgeHeadRow);
  const knowledgeBody = el('tbody');
  knowledgeBody.dataset.testid = 'm6-knowledge-rows';
  knowledgeTable.append(knowledgeHead, knowledgeBody);
  knowledgeScroll.append(knowledgeTable);
  const researchControls = el('div');
  researchControls.className = 'm6-action-block';
  const researchProjects = el('div');
  researchProjects.dataset.testid = 'm6-research-projects';
  knowledgeSection.append(knowledgeTableLabel, knowledgeScroll, researchControls, researchProjects);

  const warsSection = makeSection('m6-wars', 'm6-wars-heading', 'm6.section.wars');
  const warsList = el('div');
  warsList.dataset.testid = 'm6-wars-list';
  const warDeclareControls = el('div');
  warDeclareControls.className = 'm6-action-block';
  warsSection.append(warsList, warDeclareControls);

  const settlementsSection = makeSection('m6-settlements', 'm6-settlements-heading', 'm6.section.settlements');
  const settlementsList = el('ul');
  settlementsList.className = 'm6-list';
  settlementsList.dataset.testid = 'm6-settlements-list';
  const villageControls = el('div');
  villageControls.className = 'm6-action-block';
  settlementsSection.append(settlementsList, villageControls);

  const characterSection = makeSection('m6-character', 'm6-character-heading', 'm6.section.character');
  const characterControls = el('div');
  characterControls.className = 'm6-action-block';
  const characterName = el('p');
  characterName.dataset.testid = 'm6-character-name';
  const characterRoles = el('p');
  characterRoles.dataset.testid = 'm6-character-roles';
  const characterCarrier = el('p');
  characterCarrier.dataset.testid = 'm6-character-carrier';
  const characterRuler = el('p');
  characterRuler.dataset.testid = 'm6-character-ruler';
  characterSection.append(characterControls, characterName, characterRoles, characterCarrier, characterRuler);

  columnLeft.append(nationsSection, institutionsSection, knowledgeSection);
  columnRight.append(warsSection, settlementsSection, characterSection);

  const actionsSection = makeSection('m6-actions', 'm6-actions-heading', 'm6.actions.heading');

  const travelControls = el('div');
  travelControls.className = 'm6-action-block';
  const travelHeading = makeText('h3', 'm6.actions.travelHeading');
  const travelDestinationSelect = makeSelect(
    'm6-travel-destination',
    m6TravelDestinationOptions(),
    state.travelDestination,
    (value) => {
      state.travelDestination = value;
      render();
    },
  );
  const travelButton = makeButton('m6.travel.start', 'm6-travel');
  const travelReason = el('p');
  travelReason.className = 'action-reason m6-reason';
  travelReason.dataset.testid = 'm6-travel-reason';
  travelReason.setAttribute('id', 'm6-travel-reason');
  travelButton.setAttribute('aria-describedby', 'm6-travel-reason');
  travelButton.addEventListener('click', () => {
    if (!m6TravelAvailability(state.data, state.travelDestination, flags()).enabled) return;
    void runNonAdvanceCommand('start_free_travel', (input) => buildM6FreeTravelCommand({
      ...input,
      destinationProvinceId: state.travelDestination,
    }));
  });
  travelControls.append(
    travelHeading,
    field('m6.travel.destinationLabel', travelDestinationSelect),
    travelButton,
    travelReason,
  );

  const trainingControls = el('div');
  trainingControls.className = 'm6-action-block';
  const trainingHeading = makeText('h3', 'm6.actions.trainingHeading');
  const trainingSkillSelect = makeSelect(
    'm6-train-skill',
    m6TrainingSkillOptions(),
    state.trainingSkill,
    (value) => {
      state.trainingSkill = value;
      render();
    },
  );
  const trainButton = makeButton('m6.train.start', 'm6-train');
  const trainReason = el('p');
  trainReason.className = 'action-reason m6-reason';
  trainReason.dataset.testid = 'm6-train-reason';
  trainReason.setAttribute('id', 'm6-train-reason');
  trainButton.setAttribute('aria-describedby', 'm6-train-reason');
  trainButton.addEventListener('click', () => {
    void runNonAdvanceCommand('start_training', (input) => buildM6TrainingCommand({
      ...input,
      skillId: state.trainingSkill,
    }));
  });
  trainingControls.append(
    trainingHeading,
    field('m6.train.skillLabel', trainingSkillSelect),
    trainButton,
    trainReason,
  );

  const worldControls = el('div');
  worldControls.className = 'm6-action-block';
  const worldActionsHeading = makeText('h3', 'm6.actions.worldHeading');
  const worldButtons = el('div');
  worldButtons.className = 'buttons';
  const saveButton = makeButton('m6.world.save', 'm6-save');
  const exportButton = makeButton('m6.world.export', 'm6-export');
  const importButton = makeButton('m6.world.import', 'm6-import');
  const importFileInput = el('input');
  importFileInput.type = 'file';
  importFileInput.accept = 'application/json,.json';
  importFileInput.className = 'm6-visually-hidden';
  importFileInput.dataset.testid = 'm6-import-file';
  importFileInput.setAttribute('aria-label', localizeM6Text('m6.world.importFileLabel'));
  worldButtons.append(saveButton, exportButton, importButton, importFileInput);
  const worldActionReason = el('p');
  worldActionReason.className = 'action-reason m6-reason';
  worldActionReason.dataset.testid = 'm6-world-action-reason';
  worldActionReason.setAttribute('id', 'm6-world-action-reason');
  for (const button of [saveButton, exportButton, importButton]) {
    button.setAttribute('aria-describedby', 'm6-world-action-reason');
  }
  const exportOutputLabel = makeText('p', 'm6.world.exportOutputLabel');
  exportOutputLabel.className = 'm6-table-label';
  exportOutputLabel.setAttribute('id', 'm6-export-output-label');
  const exportOutput = el('pre');
  exportOutput.className = 'm6-export-output';
  exportOutput.dataset.testid = 'm6-export-output';
  exportOutput.setAttribute('id', 'm6-export-output');
  exportOutput.setAttribute('aria-labelledby', 'm6-export-output-label');
  worldControls.append(worldActionsHeading, worldButtons, worldActionReason, exportOutputLabel, exportOutput);
  actionsSection.append(travelControls, trainingControls, worldControls);

  const historySection = makeSection('m6-history', 'm6-history-heading', 'm6.section.history');
  const historyLabelId = 'm6-history-table-label';
  const historyLabel = makeText('p', 'm6.history.tableLabel', undefined, 'm6-history-table-label');
  historyLabel.id = historyLabelId;
  historyLabel.className = 'm6-table-label';
  const historyScroll = el('div');
  historyScroll.className = 'm6-table-scroll';
  historyScroll.dataset.testid = 'm6-history-scroll';
  historyScroll.tabIndex = 0;
  historyScroll.setAttribute('role', 'region');
  historyScroll.setAttribute('aria-label', localizeM6Text('m6.history.tableLabel'));
  const historyTable = el('table');
  historyTable.className = 'm6-table';
  historyTable.dataset.testid = 'm6-history-table';
  const historyHead = el('thead');
  const historyHeadRow = el('tr');
  for (const key of ['m6.history.columnSequence', 'm6.history.columnMonth', 'm6.history.columnEvent'] as const) {
    historyHeadRow.append(makeText('th', key));
  }
  historyHead.append(historyHeadRow);
  const historyBody = el('tbody');
  historyBody.dataset.testid = 'm6-history-rows';
  historyTable.append(historyHead, historyBody);
  historyScroll.append(historyTable);
  historySection.append(historyLabel, historyScroll);

  view.append(worldSection, layout, actionsSection, historySection);

  /* ----------------------------------------------------------------------- */
  /* Command execution                                                       */
  /* ----------------------------------------------------------------------- */

  async function reloadAfterMutation(): Promise<void> {
    if (!state.data) return;
    const worldId = state.data.state.worldId;
    const nextState = await client.load(worldId);
    state.data = await m6FetchViewData(client, nextState);
    normalizeSelections();
  }

  async function runNonAdvanceCommand(
    kind: string,
    build: (input: { readonly commandId: string; readonly expectedRevision: number; readonly actorId: string }) => ReturnType<typeof buildM6FoundInstitutionCommand>,
  ): Promise<void> {
    if (state.busy || state.advancing || state.refreshing || !state.data) return;
    const worldId = state.data.state.worldId;
    const revision = state.data.state.revision;
    const actorId = state.data.state.politics.controlledCharacterId;
    if (actorId === null) return;
    state.busy = true;
    state.commandSequence += 1;
    render();
    try {
      const command = build({
        commandId: m6CommandId(worldId, revision, kind, state.commandSequence),
        expectedRevision: revision,
        actorId: String(actorId),
      });
      const result = await client.command(command);
      if (result.status === 'applied') {
        state.status = { tone: 'good', text: localizeM6Text('m6.status.commandApplied') };
        await reloadAfterMutation();
      } else if (result.status === 'interrupted') {
        state.status = {
          tone: 'warn',
          text: localizeM6Text('m6.status.commandInterrupted', { reason: pauseReasonText(result.pauseReason) }),
        };
        await reloadAfterMutation();
      } else if (result.status === 'duplicate') {
        state.status = { tone: 'idle', text: localizeM6Text('m6.status.commandDuplicate') };
      } else {
        state.status = {
          tone: 'bad',
          text: localizeM6Text('m6.status.commandRejected', { reason: m6RejectionText(result.code) }),
        };
      }
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM6Text('m6.status.commandRejected', { reason: describeM6Error(error) }),
      };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runAdvance(): Promise<void> {
    if (state.busy || state.advancing || state.refreshing || !state.data) return;
    const worldId = state.data.state.worldId;
    const revision = state.data.state.revision;
    const actorId = state.data.state.politics.controlledCharacterId;
    if (actorId === null) return;
    const months = state.selectAdvanceMonths;
    state.advancing = true;
    state.commandSequence += 1;
    const commandId = m6CommandId(worldId, revision, 'advance', state.commandSequence);
    state.activeAdvanceId = commandId;
    render();
    try {
      const command = buildM6AdvanceCommand({
        commandId,
        actorId: String(actorId),
        expectedRevision: revision,
        months,
      });
      const result = await client.advance(command, (progress) => {
        state.progressText = localizeM6Text('m6.status.advanceProgress', {
          completed: progress.completedMonths,
          total: progress.totalMonths,
          revision: progress.revision,
          monthIndex: progress.monthIndex,
        });
        if (!disposed) render();
      });
      if (result.status === 'applied') {
        state.progressText = localizeM6Text('m6.status.advanceApplied', { months });
        state.status = { tone: 'good', text: localizeM6Text('m6.status.advanceApplied', { months }) };
        await reloadAfterMutation();
      } else if (result.status === 'interrupted') {
        state.progressText = localizeM6Text('m6.status.advanceInterrupted', {
          months,
          reason: pauseReasonText(result.pauseReason),
        });
        state.status = {
          tone: 'warn',
          text: localizeM6Text('m6.status.advanceInterrupted', {
            months,
            reason: pauseReasonText(result.pauseReason),
          }),
        };
        await reloadAfterMutation();
      } else if (result.status === 'cancelled') {
        state.progressText = localizeM6Text('m6.status.advanceCancelled', {
          completed: result.monthsCompleted,
          total: result.monthsRequested,
        });
        state.status = { tone: 'warn', text: state.progressText };
        await reloadAfterMutation();
      } else if (result.status === 'rejected') {
        state.status = {
          tone: 'bad',
          text: localizeM6Text('m6.status.advanceRejected', { reason: m6RejectionText(result.code) }),
        };
      } else if (result.status === 'duplicate') {
        state.status = { tone: 'idle', text: localizeM6Text('m6.status.commandDuplicate') };
      }
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM6Text('m6.status.advanceRejected', { reason: describeM6Error(error) }),
      };
    } finally {
      state.activeAdvanceId = null;
      state.advancing = false;
      if (!disposed) render();
    }
  }

  advanceButton.addEventListener('click', () => void runAdvance());
  cancelAdvanceButton.addEventListener('click', () => {
    if (state.activeAdvanceId === null) return;
    void client.cancel(state.activeAdvanceId);
  });

  function offerDownload(filename: string, text: string): void {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof Blob === 'undefined') return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = el('a');
    link.href = url;
    link.download = filename;
    if (typeof link.click === 'function') link.click();
    URL.revokeObjectURL(url);
  }

  async function runSaveWorld(): Promise<void> {
    if (!m6WorldActionAvailability(state.data, flags()).enabled) return;
    state.busy = true;
    render();
    try {
      const outcome = await client.save();
      state.status = { tone: 'good', text: localizeM6Text('m6.status.saved', { revision: outcome.revision }) };
    } catch (error) {
      state.status = { tone: 'bad', text: localizeM6Text('m6.status.saveFailed', { message: describeM6Error(error) }) };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runExportWorld(): Promise<void> {
    if (!m6WorldActionAvailability(state.data, flags()).enabled) return;
    const worldId = state.data!.state.worldId;
    state.busy = true;
    render();
    try {
      const text = await client.exportPortable(worldId);
      state.exportText = text;
      offerDownload(`${worldId}.json`, text);
      const bytes = new TextEncoder().encode(text).byteLength;
      state.status = { tone: 'good', text: localizeM6Text('m6.status.exported', { bytes }) };
    } catch (error) {
      state.status = { tone: 'bad', text: localizeM6Text('m6.status.exportFailed', { message: describeM6Error(error) }) };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runImportFile(file: { text(): Promise<string> }): Promise<void> {
    if (!m6WorldActionAvailability(state.data, flags()).enabled) return;
    state.busy = true;
    render();
    try {
      const text = await file.text();
      const imported = await client.importPortable(text);
      const data = await m6FetchViewData(client, imported);
      state.data = data;
      state.exportText = '';
      normalizeSelections();
      state.status = { tone: 'good', text: localizeM6Text('m6.status.imported', { revision: imported.revision }) };
      if (onWorldActivated !== undefined) {
        try {
          onWorldActivated(data.state.worldId);
        } catch (error) {
          state.status = {
            tone: 'warn',
            text: localizeM6Text('m6.status.importedUnremembered', {
              revision: imported.revision,
              worldId: data.state.worldId,
              message: describeM6Error(error),
            }),
          };
        }
      }
    } catch (error) {
      state.status = { tone: 'bad', text: localizeM6Text('m6.status.importFailed', { message: describeM6Error(error) }) };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  saveButton.addEventListener('click', () => void runSaveWorld());
  exportButton.addEventListener('click', () => void runExportWorld());
  importButton.addEventListener('click', () => {
    if (!m6WorldActionAvailability(state.data, flags()).enabled) return;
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

  function renderNations(data: M6ViewData): void {
    if (data.nations.length === 0) {
      nationsList.replaceChildren(makeText('p', 'm6.nations.empty'));
      return;
    }
    const rows = data.nations.map((nation) => {
      const row = el('li');
      row.className = 'm6-block';
      row.dataset.testid = 'm6-nation-row';
      row.dataset.nationId = nation.nationId;
      const name = el('strong');
      name.dataset.testid = 'm6-nation-name';
      name.textContent = localizeM6NationName(nation.nationId);
      const legitimacy = makeText('p', 'm6.nations.legitimacy', { value: nation.legitimacyBP }, 'm6-nation-legitimacy');
      const ruler = makeText('p', 'm6.nations.ruler', {
        name: nation.rulerCharacterId === null
          ? localizeM6Text('m6.nations.vacant')
          : m6CharacterDisplayName(data.state, nation.rulerCharacterId),
      }, 'm6-nation-ruler');
      const capital = makeText('p', 'm6.nations.capital', {
        settlement: localizeM6SettlementId(nation.capitalSettlementId),
      }, 'm6-nation-capital');
      const members = makeText('p', 'm6.nations.members', {
        settlements: nation.memberSettlementIds.map(localizeM6SettlementId).join(localizeM6Text('m6.text.listSeparator')),
      }, 'm6-nation-members');
      const war = el('p');
      war.dataset.testid = 'm6-nation-war';
      if (nation.atWar) {
        war.textContent = localizeM6Text('m6.nations.atWar');
      } else if (nation.truceUntilMonthIndex !== null && nation.truceUntilMonthIndex > data.state.clock.monthIndex) {
        war.textContent = localizeM6Text('m6.nations.truce', { month: nation.truceUntilMonthIndex });
      } else {
        war.textContent = localizeM6Text('m6.nations.peace');
      }
      row.append(name, legitimacy, ruler, capital, members, war);
      return row;
    });
    nationsList.replaceChildren(...rows);
  }

  function renderInstitutions(data: M6ViewData): void {
    const blocks = data.settlements.map((settlement) => {
      const settlementId = settlement.settlementId;
      const block = el('div');
      block.className = 'm6-block';
      block.dataset.testid = 'm6-institution-settlement';
      block.dataset.settlementId = settlementId;
      const heading = el('h3');
      heading.dataset.testid = 'm6-institution-settlement-heading';
      heading.textContent = localizeM6Text('m6.institutions.blockHeading', {
        settlement: localizeM6SettlementId(settlementId),
      });
      block.append(heading);

      const existing = data.institutions.filter((entry) => entry.settlementId === settlementId);
      if (existing.length === 0) {
        block.append(makeText('p', 'm6.institutions.empty', undefined, 'm6-institution-empty'));
      } else {
        const list = el('ul');
        list.className = 'm6-list';
        for (const institution of existing) {
          const row = el('li');
          row.dataset.testid = 'm6-institution-row';
          row.dataset.institutionId = institution.institutionId;
          row.dataset.blueprintId = institution.blueprintId;
          const roles = institution.roles.length === 0
            ? localizeM6Text('m6.text.none')
            : institution.roles.map((role) => localizeM6Text('m6.institutions.rolePair', {
              slot: localizeM6RoleSlot(role.slotId),
              holder: role.holderCharacterId === null
                ? localizeM6Text('m6.nations.vacant')
                : m6CharacterDisplayName(data.state, role.holderCharacterId),
            })).join(localizeM6Text('m6.text.roleJoiner'));
          row.textContent = localizeM6Text('m6.institutions.line', {
            blueprint: localizeM6BlueprintName(institution.blueprintId),
            status: institutionStatusText(institution.status),
            roles,
          });
          row.append(` ${m6BlueprintUpkeepText(institution.blueprintId)}`);
          list.append(row);
        }
        block.append(list);
      }

      const blueprintId = state.institutionBlueprint[settlementId] ?? m6BlueprintChoices()[0]?.blueprintId ?? '';
      const blueprintSelect = makeSelect(
        'm6-institution-blueprint',
        m6BlueprintChoices().map((choice) => ({
          value: choice.blueprintId,
          label: localizeM6Text('m6.institutions.blueprintOption', {
            name: localizeM6BlueprintName(choice.blueprintId),
            food: choice.food,
            materials: choice.materials,
          }),
        })),
        blueprintId,
        (value) => {
          state.institutionBlueprint[settlementId] = value;
          render();
        },
        { settlementId },
      );
      const availability = m6FoundInstitutionAvailability(data, settlementId, blueprintId, flags());
      const foundButton = makeButton('m6.institutions.found', 'm6-institution-found');
      foundButton.dataset.settlementId = settlementId;
      foundButton.disabled = !availability.enabled;
      const reasonId = domId('m6-institution-reason', settlementId);
      const reason = el('p');
      reason.className = 'action-reason m6-reason';
      reason.dataset.testid = 'm6-institution-reason';
      reason.dataset.settlementId = settlementId;
      reason.setAttribute('id', reasonId);
      reason.textContent = availability.reason;
      foundButton.setAttribute('aria-describedby', reasonId);
      foundButton.addEventListener('click', () => {
        void runNonAdvanceCommand('found_institution', (input) => buildM6FoundInstitutionCommand({
          ...input,
          settlementId,
          blueprintId,
        }));
      });
      block.append(field('m6.institutions.blueprintLabel', blueprintSelect), foundButton, reason);
      return block;
    });
    institutionsList.replaceChildren(...blocks);
  }

  function renderKnowledge(data: M6ViewData): void {
    const rows = data.knowledge.map((entry) => {
      const row = el('tr');
      row.dataset.testid = 'm6-knowledge-row';
      row.dataset.knowledgeId = entry.knowledgeId;
      const name = makeText('td', 'm6.knowledge.columnName', undefined, 'm6-knowledge-name');
      name.textContent = localizeM6KnowledgeName(entry.knowledgeId);
      const status = el('td');
      status.dataset.testid = 'm6-knowledge-status';
      status.textContent = knowledgeStatusText(entry.status);
      const carriers = el('td');
      carriers.dataset.testid = 'm6-knowledge-carriers';
      carriers.textContent = String(entry.carrierCount);
      const archived = el('td');
      archived.dataset.testid = 'm6-knowledge-archived';
      archived.textContent = localizeM6Text(entry.isArchived ? 'm6.knowledge.archivedYes' : 'm6.knowledge.archivedNo');
      row.append(name, status, carriers, archived);
      return row;
    });
    knowledgeBody.replaceChildren(...rows);

    const academies = m6ActiveAcademies(data);
    const academySelect = makeSelect(
      'm6-research-academy',
      academies.length === 0
        ? [{ value: '', label: localizeM6Text('m6.knowledge.academyNone') }]
        : academies.map((academy) => ({
          value: academy.institutionId,
          label: localizeM6Text('m6.knowledge.academyOption', {
            institution: localizeM6InstitutionName(academy.institutionId),
            settlement: localizeM6SettlementId(academy.settlementId),
          }),
        })),
      state.researchAcademy,
      (value) => {
        state.researchAcademy = value;
        render();
      },
    );
    const researchable = m6ResearchableKnowledge(data);
    const knowledgeSelect = makeSelect(
      'm6-research-knowledge',
      researchable.length === 0
        ? [{ value: '', label: localizeM6Text('m6.knowledge.targetNone') }]
        : researchable.map((entry) => ({
          value: entry.knowledgeId,
          label: localizeM6KnowledgeName(entry.knowledgeId),
        })),
      state.researchKnowledge,
      (value) => {
        state.researchKnowledge = value;
        render();
      },
    );
    const availability = m6StartResearchAvailability(data, state.researchAcademy, state.researchKnowledge, flags());
    const researchButton = makeButton('m6.knowledge.research', 'm6-research-start');
    researchButton.disabled = !availability.enabled;
    const reason = el('p');
    reason.className = 'action-reason m6-reason';
    reason.dataset.testid = 'm6-research-reason';
    reason.setAttribute('id', 'm6-research-reason');
    reason.textContent = availability.reason;
    researchButton.setAttribute('aria-describedby', 'm6-research-reason');
    researchButton.addEventListener('click', () => {
      void runNonAdvanceCommand('start_research', (input) => buildM6StartResearchCommand({
        ...input,
        institutionId: state.researchAcademy,
        knowledgeId: state.researchKnowledge,
      }));
    });
    researchControls.replaceChildren(
      field('m6.knowledge.academyLabel', academySelect),
      field('m6.knowledge.targetLabel', knowledgeSelect),
      researchButton,
      reason,
    );

    const heading = makeText('h3', 'm6.knowledge.projectsHeading');
    const projectRows: HTMLElement[] = [heading];
    if (data.research.length === 0) {
      projectRows.push(makeText('p', 'm6.knowledge.projectsEmpty'));
    } else {
      for (const project of data.research) {
        const row = el('p');
        row.dataset.testid = 'm6-research-row';
        row.dataset.projectId = project.projectId;
        const base = localizeM6Text('m6.knowledge.projectLine', {
          institution: localizeM6InstitutionName(project.institutionId),
          knowledge: localizeM6KnowledgeName(project.knowledgeId),
          points: project.points,
          required: project.requiredPoints === null
            ? localizeM6Text('m6.knowledge.requiredUnknown')
            : project.requiredPoints,
          materials: project.materialsPerMonth === null
            ? localizeM6Text('m6.knowledge.requiredUnknown')
            : project.materialsPerMonth,
        });
        const stalled = project.stalledMonths > 0
          ? ` ${localizeM6Text('m6.knowledge.projectStalled', { months: project.stalledMonths })}`
          : '';
        row.textContent = `${base}${stalled}`;
        projectRows.push(row);
      }
    }
    researchProjects.replaceChildren(...projectRows);
  }

  function renderWars(data: M6ViewData): void {
    if (data.wars.length === 0) {
      warsList.replaceChildren(makeText('p', 'm6.wars.empty', undefined, 'm6-wars-empty'));
    } else {
      const rows = data.wars.map((war) => {
        const block = el('div');
        block.className = 'm6-block';
        block.dataset.testid = 'm6-war-row';
        block.dataset.warId = war.warId;
        const line = makeText('p', 'm6.wars.line', {
          aggressor: localizeM6NationName(war.aggressorNationId),
          defender: localizeM6NationName(war.defenderNationId),
          war: localizeM6WarName(war.warId),
        }, 'm6-war-line');
        const score = makeText('p', 'm6.wars.score', { score: war.score }, 'm6-war-score');
        const duration = makeText('p', 'm6.wars.duration', { months: war.durationMonths }, 'm6-war-duration');
        const monthly = makeText('p', 'm6.wars.costMonthly', undefined, 'm6-war-cost-monthly');
        const total = makeText('p', 'm6.wars.costTotal', {
          food: war.totalFood,
          materials: war.totalMaterials,
          casualties: war.totalCasualties,
        }, 'm6-war-cost-total');
        const availability = m6ProposePeaceAvailability(data, war.warId, flags());
        const peaceButton = makeButton('m6.wars.peace', 'm6-war-peace');
        peaceButton.disabled = !availability.enabled;
        const reasonId = domId('m6-war-peace-reason', war.warId);
        const reason = el('p');
        reason.className = 'action-reason m6-reason';
        reason.dataset.testid = 'm6-war-peace-reason';
        reason.setAttribute('id', reasonId);
        reason.textContent = availability.reason;
        peaceButton.setAttribute('aria-describedby', reasonId);
        peaceButton.addEventListener('click', () => {
          void runNonAdvanceCommand('propose_peace', (input) => buildM6ProposePeaceCommand({ ...input, warId: war.warId }));
        });
        block.append(line, score, duration, monthly, total, peaceButton, reason);
        return block;
      });
      warsList.replaceChildren(...rows);
    }

    const targets = declareTargetOptions(data);
    const targetSelect = makeSelect(
      'm6-war-target',
      targets.length === 0
        ? [{ value: '', label: localizeM6Text('m6.wars.targetNone') }]
        : targets.map((nationId) => ({
          value: nationId,
          label: localizeM6NationName(nationId),
        })),
      state.warTarget,
      (value) => {
        state.warTarget = value;
        render();
      },
    );
    const availability = m6DeclareWarAvailability(data, state.warTarget, flags());
    const declareButton = makeButton('m6.wars.declare', 'm6-war-declare');
    declareButton.disabled = !availability.enabled;
    const reason = el('p');
    reason.className = 'action-reason m6-reason';
    reason.dataset.testid = 'm6-war-declare-reason';
    reason.setAttribute('id', 'm6-war-declare-reason');
    reason.textContent = availability.reason;
    declareButton.setAttribute('aria-describedby', 'm6-war-declare-reason');
    declareButton.addEventListener('click', () => {
      void runNonAdvanceCommand('declare_war', (input) => buildM6DeclareWarCommand({
        ...input,
        targetNationId: state.warTarget,
      }));
    });
    warDeclareControls.replaceChildren(
      field('m6.wars.targetLabel', targetSelect),
      declareButton,
      reason,
    );
  }

  function renderSettlements(data: M6ViewData): void {
    const rows = data.settlements.map((settlement) => {
      const row = el('li');
      row.className = 'm6-block';
      row.dataset.testid = 'm6-settlement-row';
      row.dataset.settlementId = settlement.settlementId;
      const name = localizeM6SettlementId(settlement.settlementId)
        + (settlement.isVillage ? localizeM6Text('m6.settlements.villageTag') : '');
      row.textContent = localizeM6Text('m6.settlements.row', {
        name,
        population: settlement.population,
        nation: localizeM6NationName(settlement.nationId),
      });
      return row;
    });
    settlementsList.replaceChildren(...rows);

    const parentSelect = makeSelect(
      'm6-village-parent',
      data.settlements.map((settlement) => ({
        value: settlement.settlementId,
        label: localizeM6SettlementId(settlement.settlementId),
      })),
      state.villageParent,
      (value) => {
        state.villageParent = value;
        normalizeSelections();
        render();
      },
    );
    const provinces = provinceOptions(state.villageParent, data);
    const provinceSelect = makeSelect(
      'm6-village-province',
      provinces.length === 0
        ? [{ value: '', label: localizeM6Text('m6.settlements.provinceNone') }]
        : provinces.map((provinceId) => ({ value: provinceId, label: localizeM6ProvinceId(provinceId) })),
      state.villageProvince,
      (value) => {
        state.villageProvince = value;
        normalizeSelections();
        render();
      },
    );
    const governors = governorOptions(data, state.villageParent, state.villageProvince);
    const governorSelect = makeSelect(
      'm6-village-governor',
      governors.length === 0
        ? [{ value: '', label: localizeM6Text('m6.settlements.governorNone') }]
        : governors.map((characterId) => ({
          value: characterId,
          label: m6CharacterDisplayName(data.state, characterId),
        })),
      state.villageGovernor,
      (value) => {
        state.villageGovernor = value;
        render();
      },
    );
    const availability = m6FoundVillageAvailability(
      data,
      state.villageParent,
      state.villageProvince,
      state.villageGovernor === '' ? null : state.villageGovernor,
      flags(),
    );
    const foundButton = makeButton('m6.settlements.found', 'm6-village-found');
    foundButton.disabled = !availability.enabled;
    const reason = el('p');
    reason.className = 'action-reason m6-reason';
    reason.dataset.testid = 'm6-village-reason';
    reason.setAttribute('id', 'm6-village-reason');
    reason.textContent = availability.reason;
    foundButton.setAttribute('aria-describedby', 'm6-village-reason');
    foundButton.addEventListener('click', () => {
      if (state.villageGovernor === '') return;
      const governorCharacterId = state.villageGovernor;
      void runNonAdvanceCommand('found_village', (input) => buildM6FoundVillageCommand({
        ...input,
        parentSettlementId: state.villageParent,
        provinceId: state.villageProvince,
        governorCharacterId,
      }));
    });
    villageControls.replaceChildren(
      field('m6.settlements.parentLabel', parentSelect),
      field('m6.settlements.provinceLabel', provinceSelect),
      field('m6.settlements.governorLabel', governorSelect),
      makeText('p', 'm6.settlements.cost', undefined, 'm6-village-cost'),
      foundButton,
      reason,
    );
  }

  function renderCharacter(data: M6ViewData): void {
    const select = makeSelect(
      'm6-character-select',
      data.state.characters.map((character) => ({
        value: character.characterId,
        label: m6CharacterDisplayName(data.state, character.characterId),
      })),
      state.characterId,
      (value) => {
        state.characterId = value;
        render();
      },
    );
    characterControls.replaceChildren(field('m6.character.selectLabel', select));
    characterName.textContent = m6CharacterDisplayName(data.state, state.characterId === '' ? null : state.characterId);
    const inspection = m6CharacterInspector(data, state.characterId);
    characterRoles.textContent = localizeM6Text('m6.character.roles', { roles: inspection.roles });
    characterCarrier.textContent = localizeM6Text('m6.character.carrier', { value: inspection.carrier });
    characterRuler.textContent = localizeM6Text('m6.character.ruler', { value: inspection.ruler });
  }

  function renderHistory(data: M6ViewData): void {
    const events = [...data.state.events]
      .sort((left, right) => right.sequence - left.sequence)
      .slice(0, 200);
    if (events.length === 0) {
      const row = el('tr');
      const cell = makeText('td', 'm6.history.empty');
      row.append(cell);
      historyBody.replaceChildren(row);
      return;
    }
    const naming = m6EventNamingFor(data.state);
    const rows = events.map((event) => {
      const row = el('tr');
      row.dataset.testid = 'm6-history-row';
      row.dataset.type = event.type;
      row.dataset.sequence = String(event.sequence);
      const sequence = el('td');
      sequence.textContent = String(event.sequence);
      const month = el('td');
      month.textContent = String(event.monthIndex);
      const eventCell = el('td');
      eventCell.dataset.testid = 'm6-history-event';
      eventCell.textContent = m6EventSummary(event, naming);
      row.append(sequence, month, eventCell);
      return row;
    });
    historyBody.replaceChildren(...rows);
  }

  function render(): void {
    statusElement.textContent = state.status.text;
    statusElement.dataset.tone = state.status.tone;
    advanceMonthsSelect.value = String(state.selectAdvanceMonths);
    advanceProgress.textContent = state.progressText;
    cancelAdvanceButton.disabled = !state.advancing;
    cancelAdvanceReason.textContent = state.advancing ? '' : localizeM6Text('m6.reason.cancelNotRunning');
    const data = state.data;
    const currentFlags = flags();
    const travelAvailability = m6TravelAvailability(data, state.travelDestination, currentFlags);
    travelDestinationSelect.value = state.travelDestination;
    travelButton.disabled = !travelAvailability.enabled;
    travelReason.textContent = travelAvailability.reason;
    const trainingAvailability = m6TrainingAvailability(data, state.trainingSkill, currentFlags);
    trainingSkillSelect.value = state.trainingSkill;
    trainButton.disabled = !trainingAvailability.enabled;
    trainReason.textContent = trainingAvailability.reason;
    const worldAvailability = m6WorldActionAvailability(data, currentFlags);
    saveButton.disabled = !worldAvailability.enabled;
    exportButton.disabled = !worldAvailability.enabled;
    importButton.disabled = !worldAvailability.enabled;
    worldActionReason.textContent = worldAvailability.reason;
    exportOutput.textContent = state.exportText;
    if (!data) {
      worldSummary.textContent = localizeM6Text('m6.status.loading');
      worldControlled.textContent = localizeM6Text('m6.world.controlled', { name: localizeM6Text('m6.text.none') });
      advanceButton.disabled = true;
      advanceReason.textContent = localizeM6Text('m6.reason.noActor');
      nationsList.replaceChildren();
      institutionsList.replaceChildren();
      knowledgeBody.replaceChildren();
      researchControls.replaceChildren();
      researchProjects.replaceChildren();
      warsList.replaceChildren();
      warDeclareControls.replaceChildren();
      settlementsList.replaceChildren();
      villageControls.replaceChildren();
      characterControls.replaceChildren();
      historyBody.replaceChildren();
      return;
    }
    worldSummary.textContent = localizeM6Text('m6.world.summary', {
      month: data.state.clock.monthIndex,
      revision: data.state.revision,
    });
    worldControlled.textContent = localizeM6Text('m6.world.controlled', {
      name: m6CharacterDisplayName(data.state, data.state.politics.controlledCharacterId),
    });
    const advanceAvailability: M6Availability = m6AdvanceAvailability(data, flags());
    advanceButton.disabled = !advanceAvailability.enabled;
    advanceReason.textContent = advanceAvailability.reason;
    renderNations(data);
    renderInstitutions(data);
    renderKnowledge(data);
    renderWars(data);
    renderSettlements(data);
    renderCharacter(data);
    renderHistory(data);
  }

  root.replaceChildren(view);
  render();

  void (async () => {
    try {
      const data = await m6FetchViewData(client, initialState);
      state.data = data;
      normalizeSelections();
      state.status = { tone: 'good', text: localizeM6Text('m6.status.ready') };
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM6Text('m6.status.loadFailed', { message: describeM6Error(error) }),
      };
    }
    if (!disposed) render();
  })();

  return () => {
    disposed = true;
  };
}
