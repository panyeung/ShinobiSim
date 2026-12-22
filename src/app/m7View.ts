import type { M7NonAdvanceCommand } from '../workers/m7Protocol';
import {
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_AWAKENED_END_MONTHS,
  M7_ESCALATION_CAP_BP,
  M7_NON_AWAKENED_CAP_BP,
  M7_PACT_BREACH_LIMIT,
  type M7ArchiveEvent,
  type M7WorldState,
} from '../simulation/core/m7Types';
import { M7_PACT_KINDS, type M7PactKind } from '../simulation/supernatural/types';
import { localizeM6ProvinceId, localizeM6SettlementId } from './m6Localization';
import {
  buildM7AdvanceCommand,
  buildM7BreakPactCommand,
  buildM7ConfrontCreatureCommand,
  buildM7CreateBirthCommand,
  buildM7EnterRealmCommand,
  buildM7ExploreRuinCommand,
  buildM7LeaveRealmCommand,
  buildM7OfferPactCommand,
  buildM7TransferArtifactCommand,
  m7ActorCanSpend,
  m7AdvanceAvailability,
  m7BirthLocationOptions,
  m7BirthTemplateOptions,
  m7BreakPactAvailability,
  m7CharacterDisplayName,
  m7CharacterInspector,
  m7CommandId,
  m7ConfrontCreatureAvailability,
  m7CreateBirthAvailability,
  m7EnterRealmAvailability,
  m7EventNamingFor,
  m7EventSummary,
  m7ExploreRuinAvailability,
  m7FetchViewData,
  m7LeaveRealmAvailability,
  m7OfferPactAvailability,
  m7PactPatronKind,
  m7PactPatronOptions,
  m7PatronLabel,
  m7RecipientOptions,
  m7RefLabel,
  m7RejectionText,
  m7SettlementOptions,
  m7TransferArtifactAvailability,
  m7WorldActionAvailability,
  M7_ADVANCE_MONTH_OPTIONS,
  type M7ActionFlags,
  type M7ClientPort,
  type M7ViewData,
} from './m7App';
import {
  describeM7Error,
  localizeM7Approach,
  localizeM7ArtifactName,
  localizeM7ArtifactStatus,
  localizeM7AwakenedStatus,
  localizeM7BreakthroughSerialName,
  localizeM7CapabilityName,
  localizeM7ConfrontApproach,
  localizeM7CreatureName,
  localizeM7CreatureStatus,
  localizeM7EndReason,
  localizeM7GoalKind,
  localizeM7MemoryKind,
  localizeM7ObligationKind,
  localizeM7PactKindName,
  localizeM7PactSerialName,
  localizeM7PathName,
  localizeM7ProvenanceKind,
  localizeM7RealmName,
  localizeM7RealmStatus,
  localizeM7RuinName,
  localizeM7RuinStatus,
  localizeM7Text,
  localizeM7TitheResource,
  localizeM7Trigger,
  type M7UiTextKey,
} from './m7Localization';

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
  data: M7ViewData | null;
  status: StatusState;
  busy: boolean;
  advancing: boolean;
  refreshing: boolean;
  commandSequence: number;
  activeAdvanceId: string | null;
  selectAdvanceMonths: number;
  ruinApproach: Record<string, string>;
  artifactRecipient: Record<string, string>;
  creatureApproach: Record<string, string>;
  pactKind: M7PactKind;
  pactPatron: string;
  pactSettlement: string;
  birthTemplateId: string;
  birthLocationId: string;
  characterId: string;
  exportText: string;
  progressText: string;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  return document.createElement(tag);
}

function makeText(
  tag: 'p' | 'span' | 'li' | 'h1' | 'h2' | 'h3' | 'td' | 'th' | 'strong',
  key: M7UiTextKey,
  params?: Readonly<Record<string, string | number>>,
  testId?: string,
): HTMLElement {
  const element = el(tag);
  element.textContent = localizeM7Text(key, params);
  if (testId !== undefined) element.dataset.testid = testId;
  return element;
}

function makeButton(key: M7UiTextKey, testId: string): HTMLButtonElement {
  const button = el('button');
  button.type = 'button';
  button.dataset.testid = testId;
  button.textContent = localizeM7Text(key);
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

function field(labelKey: M7UiTextKey, control: HTMLElement): HTMLElement {
  const wrapper = el('label');
  wrapper.className = 'm6-field';
  const caption = el('span');
  caption.textContent = localizeM7Text(labelKey);
  wrapper.append(caption, control);
  return wrapper;
}

function replaceSelectOptions(select: HTMLSelectElement, options: readonly OptionSpec[], selected: string): void {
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

function domId(prefix: string, raw: string): string {
  return `${prefix}-${raw.replace(/[^A-Za-z0-9]+/g, '-')}`;
}

function pauseReasonText(reason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED'): string {
  return localizeM7Text(reason === 'CONTROLLED_CHARACTER_DIED'
    ? 'm7.advance.pauseControlledDied'
    : 'm7.advance.pauseFocusedDied');
}

export function mountM7Playtest(
  root: HTMLElement,
  client: M7ClientPort,
  initialState: M7WorldState,
  onBack: () => void,
  onWorldActivated?: (worldId: string) => void,
): () => void {
  const state: ViewState = {
    data: null,
    status: { tone: 'idle', text: localizeM7Text('m7.status.loading') },
    busy: false,
    advancing: false,
    refreshing: false,
    commandSequence: 0,
    activeAdvanceId: null,
    selectAdvanceMonths: M7_ADVANCE_MONTH_OPTIONS[0],
    ruinApproach: {},
    artifactRecipient: {},
    creatureApproach: {},
    pactKind: M7_PACT_KINDS[0],
    pactPatron: '',
    pactSettlement: '',
    birthTemplateId: m7BirthTemplateOptions()[0]?.templateId ?? '',
    birthLocationId: m7BirthTemplateOptions()[0]?.locationIds[0] ?? '',
    characterId: initialState.politics.controlledCharacterId === null
      ? ''
      : String(initialState.politics.controlledCharacterId),
    exportText: '',
    progressText: localizeM7Text('m7.advance.idle'),
  };
  let disposed = false;

  const flags = (): M7ActionFlags => ({
    busy: state.busy,
    advancing: state.advancing,
    refreshing: state.refreshing,
  });

  function livingActorId(data: M7ViewData): string | null {
    const controlled = data.state.politics.controlledCharacterId;
    if (controlled === null) return null;
    const id = String(controlled);
    const character = data.state.characters.find((entry) => String(entry.characterId) === id);
    return character !== undefined && character.status === 'living' ? id : null;
  }

  function defaultBirthLocation(templateId: string): string {
    const template = m7BirthTemplateOptions().find((entry) => entry.templateId === templateId);
    const locations = template?.locationIds ?? [];
    const data = state.data;
    const actorId = data === null ? null : livingActorId(data);
    const actorLocation = actorId === null || data === null
      ? null
      : data.state.characters.find((entry) => String(entry.characterId) === actorId)?.locationId;
    const current = actorLocation === null || actorLocation === undefined ? null : String(actorLocation);
    return current !== null && locations.includes(current) ? current : locations[0] ?? '';
  }

  function normalizeSelections(): void {
    const data = state.data;
    if (!data) return;
    const actorId = livingActorId(data);
    for (const ruin of data.ruins) {
      const current = state.ruinApproach[String(ruin.ruinId)];
      if (current !== 'cautious' && current !== 'bold') state.ruinApproach[String(ruin.ruinId)] = 'cautious';
    }
    const recipients = m7RecipientOptions(data, actorId).map((option) => option.value);
    for (const artifact of data.artifacts) {
      const key = String(artifact.artifactId);
      const current = state.artifactRecipient[key];
      if (current === undefined || !recipients.includes(current)) {
        state.artifactRecipient[key] = recipients[0] ?? '';
      }
    }
    for (const creature of data.creatures) {
      const key = String(creature.creatureId);
      const current = state.creatureApproach[key];
      if (current !== 'drive_off' && current !== 'slay') state.creatureApproach[key] = 'drive_off';
    }
    if (!(M7_PACT_KINDS as readonly string[]).includes(state.pactKind)) state.pactKind = M7_PACT_KINDS[0];
    const patrons = m7PactPatronOptions(data, state.pactKind).map((option) => option.value);
    if (!patrons.includes(state.pactPatron)) state.pactPatron = patrons[0] ?? '';
    const settlements = m7SettlementOptions(data).map((option) => option.value);
    if (!settlements.includes(state.pactSettlement)) {
      state.pactSettlement = settlements.find((settlementId) => m7ActorCanSpend(data, settlementId))
        ?? settlements[0]
        ?? '';
    }
    const characterIds = data.state.characters.map((character) => String(character.characterId));
    if (!characterIds.includes(state.characterId)) {
      state.characterId = data.state.politics.controlledCharacterId === null
        ? data.state.characters.find((character) => character.status === 'living')?.characterId ?? characterIds[0] ?? ''
        : String(data.state.politics.controlledCharacterId);
    }
    const birthTemplates = m7BirthTemplateOptions();
    if (!birthTemplates.some((template) => template.templateId === state.birthTemplateId)) {
      state.birthTemplateId = birthTemplates[0]?.templateId ?? '';
    }
    state.birthLocationId = defaultBirthLocation(state.birthTemplateId);
  }

  /* ----------------------------------------------------------------------- */
  /* Skeleton                                                                */
  /* ----------------------------------------------------------------------- */

  const view = el('div');
  view.className = 'm7-view m6-view';
  view.dataset.testid = 'm7-view';

  const header = el('header');
  const title = makeText('h1', 'm7.title');
  const subtitle = makeText('p', 'm7.subtitle');
  subtitle.className = 'subtitle';
  const statusElement = el('p');
  statusElement.className = 'status m6-status';
  statusElement.dataset.testid = 'm7-status';
  statusElement.dataset.tone = 'idle';
  statusElement.setAttribute('role', 'status');
  statusElement.setAttribute('aria-live', 'polite');
  const backButton = makeButton('m7.back', 'm7-back');
  backButton.addEventListener('click', () => onBack());
  header.append(title, subtitle, statusElement, backButton);
  view.append(header);

  const makeSection = (testId: string, headingId: string, headingKey: M7UiTextKey): HTMLElement => {
    const section = el('section');
    section.className = 'card m6-panel';
    section.dataset.testid = testId;
    section.setAttribute('aria-labelledby', headingId);
    const heading = el('h2');
    heading.id = headingId;
    heading.textContent = localizeM7Text(headingKey);
    section.append(heading);
    return section;
  };

  const worldSection = makeSection('m7-world', 'm7-world-heading', 'm7.section.world');
  const worldSummary = el('p');
  worldSummary.dataset.testid = 'm7-world-summary';
  const worldControlled = el('p');
  worldControlled.dataset.testid = 'm7-world-controlled';
  const advanceMonthsSelect = makeSelect(
    'm7-advance-months',
    M7_ADVANCE_MONTH_OPTIONS.map((months) => ({
      value: String(months),
      label: localizeM7Text('m7.advance.monthsOption', { months }),
    })),
    String(state.selectAdvanceMonths),
    (value) => {
      state.selectAdvanceMonths = Number(value) || M7_ADVANCE_MONTH_OPTIONS[0];
      render();
    },
  );
  const advanceButtons = el('div');
  advanceButtons.className = 'buttons';
  const advanceButton = makeButton('m7.advance.start', 'm7-advance');
  const cancelAdvanceButton = makeButton('m7.advance.cancel', 'm7-cancel-advance');
  cancelAdvanceButton.addEventListener('click', () => {
    if (state.activeAdvanceId === null) return;
    void client.cancel(state.activeAdvanceId);
  });
  advanceButtons.append(advanceButton, cancelAdvanceButton);
  const advanceReason = el('p');
  advanceReason.className = 'action-reason m6-reason';
  advanceReason.dataset.testid = 'm7-advance-reason';
  advanceReason.setAttribute('id', 'm7-advance-reason');
  advanceButton.setAttribute('aria-describedby', 'm7-advance-reason');
  const cancelAdvanceReason = el('p');
  cancelAdvanceReason.className = 'action-reason m6-reason';
  cancelAdvanceReason.dataset.testid = 'm7-cancel-advance-reason';
  cancelAdvanceReason.setAttribute('id', 'm7-cancel-advance-reason');
  cancelAdvanceButton.setAttribute('aria-describedby', 'm7-cancel-advance-reason');
  const advanceProgress = el('p');
  advanceProgress.dataset.testid = 'm7-advance-progress';
  advanceProgress.setAttribute('aria-live', 'polite');
  const advancePolicy = makeText('p', 'm7.advance.policy', undefined, 'm7-advance-policy');
  advancePolicy.className = 'm6-table-label';

  const worldActionsHeading = makeText('h3', 'm7.worldActions.heading');
  const worldButtons = el('div');
  worldButtons.className = 'buttons';
  const saveButton = makeButton('m7.world.save', 'm7-save');
  const exportButton = makeButton('m7.world.export', 'm7-export');
  const importButton = makeButton('m7.world.import', 'm7-import');
  const importFileInput = el('input');
  importFileInput.type = 'file';
  importFileInput.accept = 'application/json,.json';
  importFileInput.className = 'm6-visually-hidden';
  importFileInput.dataset.testid = 'm7-import-file';
  importFileInput.setAttribute('aria-label', localizeM7Text('m7.world.importFileLabel'));
  worldButtons.append(saveButton, exportButton, importButton, importFileInput);
  const worldActionReason = el('p');
  worldActionReason.className = 'action-reason m6-reason';
  worldActionReason.dataset.testid = 'm7-world-action-reason';
  worldActionReason.setAttribute('id', 'm7-world-action-reason');
  for (const button of [saveButton, exportButton, importButton]) {
    button.setAttribute('aria-describedby', 'm7-world-action-reason');
  }
  const birthHeading = makeText('h3', 'm7.birth.heading');
  const birthBlock = el('div');
  birthBlock.className = 'm6-action-block';
  const birthTemplateSelect = el('select');
  birthTemplateSelect.dataset.testid = 'm7-birth-template';
  birthTemplateSelect.addEventListener('change', () => {
    state.birthTemplateId = birthTemplateSelect.value;
    state.birthLocationId = defaultBirthLocation(state.birthTemplateId);
    render();
  });
  const birthLocationSelect = el('select');
  birthLocationSelect.dataset.testid = 'm7-birth-location';
  birthLocationSelect.addEventListener('change', () => {
    state.birthLocationId = birthLocationSelect.value;
    render();
  });
  const birthButton = makeButton('m7.birth.action', 'm7-birth');
  birthButton.setAttribute('aria-describedby', 'm7-birth-reason');
  birthButton.addEventListener('click', () => {
    const templateId = state.birthTemplateId;
    const locationId = state.birthLocationId;
    void runNonAdvanceCommand('create_birth', ({ commandId, expectedRevision, actorId }) =>
      buildM7CreateBirthCommand({ commandId, expectedRevision, actorId, templateId, locationId }));
  });
  const birthReason = el('p');
  birthReason.className = 'action-reason m6-reason';
  birthReason.dataset.testid = 'm7-birth-reason';
  birthReason.setAttribute('id', 'm7-birth-reason');
  birthBlock.append(
    field('m7.birth.templateLabel', birthTemplateSelect),
    field('m7.birth.locationLabel', birthLocationSelect),
    birthButton,
    birthReason,
  );
  const exportOutputLabel = makeText('p', 'm7.world.exportOutputLabel');
  exportOutputLabel.className = 'm6-table-label';
  exportOutputLabel.setAttribute('id', 'm7-export-output-label');
  const exportOutput = el('pre');
  exportOutput.className = 'm6-export-output';
  exportOutput.dataset.testid = 'm7-export-output';
  exportOutput.setAttribute('aria-labelledby', 'm7-export-output-label');

  worldSection.append(
    worldSummary,
    worldControlled,
    field('m7.advance.monthsLabel', advanceMonthsSelect),
    advanceButtons,
    advanceReason,
    cancelAdvanceReason,
    advanceProgress,
    advancePolicy,
    worldActionsHeading,
    worldButtons,
    worldActionReason,
    birthHeading,
    birthBlock,
    exportOutputLabel,
    exportOutput,
  );

  const layout = el('div');
  layout.className = 'm6-layout';
  layout.dataset.testid = 'm7-layout';
  const columnLeft = el('div');
  columnLeft.className = 'm6-column';
  const columnRight = el('div');
  columnRight.className = 'm6-column';
  layout.append(columnLeft, columnRight);

  const ruinsSection = makeSection('m7-ruins', 'm7-ruins-heading', 'm7.section.ruins');
  const ruinsList = el('div');
  ruinsList.dataset.testid = 'm7-ruins-list';
  ruinsSection.append(ruinsList);

  const artifactsSection = makeSection('m7-artifacts', 'm7-artifacts-heading', 'm7.section.artifacts');
  const artifactsList = el('div');
  artifactsList.dataset.testid = 'm7-artifacts-list';
  artifactsSection.append(artifactsList);

  const creaturesSection = makeSection('m7-creatures', 'm7-creatures-heading', 'm7.section.creatures');
  const creaturesList = el('div');
  creaturesList.dataset.testid = 'm7-creatures-list';
  creaturesSection.append(creaturesList);

  const pactsSection = makeSection('m7-pacts', 'm7-pacts-heading', 'm7.section.pacts');
  const pactsList = el('div');
  pactsList.dataset.testid = 'm7-pacts-list';
  const offerControls = el('div');
  offerControls.className = 'm6-action-block';
  offerControls.dataset.testid = 'm7-pact-offer-controls';
  pactsSection.append(pactsList, offerControls);

  const realmsSection = makeSection('m7-realms', 'm7-realms-heading', 'm7.section.realms');
  const realmsList = el('div');
  realmsList.dataset.testid = 'm7-realms-list';
  realmsSection.append(realmsList);

  const breakthroughsSection = makeSection('m7-breakthroughs', 'm7-breakthroughs-heading', 'm7.section.breakthroughs');
  const breakthroughsContent = el('div');
  breakthroughsContent.dataset.testid = 'm7-breakthroughs-content';
  breakthroughsSection.append(breakthroughsContent);

  columnLeft.append(ruinsSection, artifactsSection, creaturesSection);
  columnRight.append(pactsSection, realmsSection, breakthroughsSection);

  const characterSection = makeSection('m7-character', 'm7-character-heading', 'm7.section.character');
  const characterContent = el('div');
  characterContent.dataset.testid = 'm7-character-content';
  characterSection.append(characterContent);

  const historySection = makeSection('m7-history', 'm7-history-heading', 'm7.section.history');
  const historyLabelId = 'm7-history-table-label';
  const historyLabel = makeText('p', 'm7.history.tableLabel', undefined, 'm7-history-table-label');
  historyLabel.id = historyLabelId;
  historyLabel.className = 'm6-table-label';
  const historyScroll = el('div');
  historyScroll.className = 'm6-table-scroll';
  historyScroll.dataset.testid = 'm7-history-scroll';
  historyScroll.tabIndex = 0;
  historyScroll.setAttribute('role', 'region');
  historyScroll.setAttribute('aria-label', localizeM7Text('m7.history.tableLabel'));
  const historyTable = el('table');
  historyTable.className = 'm6-table';
  historyTable.dataset.testid = 'm7-history-table';
  const historyHead = el('thead');
  const historyHeadRow = el('tr');
  for (const key of ['m7.history.columnSequence', 'm7.history.columnMonth', 'm7.history.columnEvent'] as const) {
    historyHeadRow.append(makeText('th', key));
  }
  historyHead.append(historyHeadRow);
  const historyBody = el('tbody');
  historyBody.dataset.testid = 'm7-history-rows';
  historyTable.append(historyHead, historyBody);
  historyScroll.append(historyTable);
  historySection.append(historyLabel, historyScroll);

  view.append(worldSection, layout, characterSection, historySection);

  /* ----------------------------------------------------------------------- */
  /* Command execution                                                       */
  /* ----------------------------------------------------------------------- */

  async function reloadAfterMutation(): Promise<void> {
    if (!state.data) return;
    const worldId = state.data.state.worldId;
    const nextState = await client.load(worldId);
    state.data = await m7FetchViewData(client, nextState);
    normalizeSelections();
  }

  async function runNonAdvanceCommand(
    kind: string,
    build: (input: { readonly commandId: string; readonly expectedRevision: number; readonly actorId: string }) => M7NonAdvanceCommand,
  ): Promise<void> {
    if (state.busy || state.advancing || state.refreshing || !state.data) return;
    const worldId = state.data.state.worldId;
    const revision = state.data.state.revision;
    const actorId = livingActorId(state.data);
    if (actorId === null) return;
    state.busy = true;
    state.commandSequence += 1;
    render();
    try {
      const command = build({
        commandId: m7CommandId(worldId, revision, kind, state.commandSequence),
        expectedRevision: revision,
        actorId,
      });
      const result = await client.command(command);
      if (result.status === 'applied') {
        state.status = { tone: 'good', text: localizeM7Text('m7.status.commandApplied') };
        await reloadAfterMutation();
      } else if (result.status === 'interrupted') {
        state.status = {
          tone: 'warn',
          text: localizeM7Text('m7.status.commandInterrupted', { reason: pauseReasonText(result.pauseReason) }),
        };
        await reloadAfterMutation();
      } else if (result.status === 'duplicate') {
        state.status = { tone: 'idle', text: localizeM7Text('m7.status.commandDuplicate') };
      } else {
        state.status = {
          tone: 'bad',
          text: localizeM7Text('m7.status.commandRejected', { reason: m7RejectionText(result.code) }),
        };
      }
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM7Text('m7.status.commandRejected', { reason: describeM7Error(error) }),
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
    const actorId = livingActorId(state.data);
    if (actorId === null) return;
    const months = state.selectAdvanceMonths;
    state.advancing = true;
    state.commandSequence += 1;
    const commandId = m7CommandId(worldId, revision, 'advance', state.commandSequence);
    state.activeAdvanceId = commandId;
    render();
    try {
      const command = buildM7AdvanceCommand({
        commandId,
        actorId,
        expectedRevision: revision,
        months,
      });
      const result = await client.advance(command, (progress) => {
        state.progressText = localizeM7Text('m7.status.advanceProgress', {
          completed: progress.completedMonths,
          total: progress.totalMonths,
          revision: progress.revision,
          monthIndex: progress.monthIndex,
        });
        if (!disposed) render();
      });
      if (result.status === 'applied') {
        state.progressText = localizeM7Text('m7.status.advanceApplied', { months });
        state.status = { tone: 'good', text: localizeM7Text('m7.status.advanceApplied', { months }) };
        await reloadAfterMutation();
      } else if (result.status === 'interrupted') {
        state.progressText = localizeM7Text('m7.status.advanceInterrupted', {
          months,
          reason: pauseReasonText(result.pauseReason),
        });
        state.status = {
          tone: 'warn',
          text: localizeM7Text('m7.status.advanceInterrupted', {
            months,
            reason: pauseReasonText(result.pauseReason),
          }),
        };
        await reloadAfterMutation();
      } else if (result.status === 'cancelled') {
        state.progressText = localizeM7Text('m7.status.advanceCancelled', {
          completed: result.monthsCompleted,
          total: result.monthsRequested,
        });
        state.status = { tone: 'warn', text: state.progressText };
        await reloadAfterMutation();
      } else if (result.status === 'rejected') {
        state.status = {
          tone: 'bad',
          text: localizeM7Text('m7.status.advanceRejected', { reason: m7RejectionText(result.code) }),
        };
      } else if (result.status === 'duplicate') {
        state.status = { tone: 'idle', text: localizeM7Text('m7.status.commandDuplicate') };
      }
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM7Text('m7.status.advanceRejected', { reason: describeM7Error(error) }),
      };
    } finally {
      state.activeAdvanceId = null;
      state.advancing = false;
      if (!disposed) render();
    }
  }

  advanceButton.addEventListener('click', () => void runAdvance());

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
    if (!m7WorldActionAvailability(state.data, flags()).enabled) return;
    state.busy = true;
    render();
    try {
      const outcome = await client.save();
      state.status = { tone: 'good', text: localizeM7Text('m7.status.saved', { revision: outcome.revision }) };
    } catch (error) {
      state.status = { tone: 'bad', text: localizeM7Text('m7.status.saveFailed', { message: describeM7Error(error) }) };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runExportWorld(): Promise<void> {
    if (!m7WorldActionAvailability(state.data, flags()).enabled) return;
    const worldId = state.data!.state.worldId;
    state.busy = true;
    render();
    try {
      const text = await client.exportPortable(worldId);
      state.exportText = text;
      offerDownload(`${worldId}.json`, text);
      const bytes = new TextEncoder().encode(text).byteLength;
      state.status = { tone: 'good', text: localizeM7Text('m7.status.exported', { bytes }) };
    } catch (error) {
      state.status = { tone: 'bad', text: localizeM7Text('m7.status.exportFailed', { message: describeM7Error(error) }) };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  async function runImportFile(file: { text(): Promise<string> }): Promise<void> {
    if (!m7WorldActionAvailability(state.data, flags()).enabled) return;
    state.busy = true;
    render();
    try {
      const text = await file.text();
      const imported = await client.importPortable(text);
      const data = await m7FetchViewData(client, imported);
      state.data = data;
      state.exportText = '';
      normalizeSelections();
      state.status = { tone: 'good', text: localizeM7Text('m7.status.imported', { revision: imported.revision }) };
      if (onWorldActivated !== undefined) {
        try {
          onWorldActivated(data.state.worldId);
        } catch (error) {
          state.status = {
            tone: 'warn',
            text: localizeM7Text('m7.status.importedUnremembered', {
              revision: imported.revision,
              worldId: data.state.worldId,
              message: describeM7Error(error),
            }),
          };
        }
      }
    } catch (error) {
      state.status = { tone: 'bad', text: localizeM7Text('m7.status.importFailed', { message: describeM7Error(error) }) };
    } finally {
      state.busy = false;
      if (!disposed) render();
    }
  }

  saveButton.addEventListener('click', () => void runSaveWorld());
  exportButton.addEventListener('click', () => void runExportWorld());
  importButton.addEventListener('click', () => {
    if (!m7WorldActionAvailability(state.data, flags()).enabled) return;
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

  function artifactName(data: M7ViewData, artifactId: string): string {
    const artifact = data.artifacts.find((entry) => String(entry.artifactId) === artifactId);
    return artifact === undefined ? localizeM7Text('m7.artifact.unknown') : localizeM7ArtifactName(artifact.blueprintId);
  }

  function ruinName(data: M7ViewData, ruinId: string): string {
    const ruin = data.ruins.find((entry) => String(entry.ruinId) === ruinId);
    return ruin === undefined ? localizeM7Text('m7.ruin.unknown') : localizeM7RuinName(ruin.blueprintId);
  }

  function renderRuins(data: M7ViewData, currentFlags: M7ActionFlags): void {
    const rows = data.ruins.map((ruin) => {
      const ruinId = String(ruin.ruinId);
      const row = el('div');
      row.className = 'm6-block';
      row.dataset.testid = 'm7-ruin-row';
      row.dataset.ruinId = ruinId;
      row.dataset.blueprintId = String(ruin.blueprintId);
      const name = el('strong');
      name.dataset.testid = 'm7-ruin-name';
      name.textContent = localizeM7RuinName(ruin.blueprintId);
      const province = makeText('p', 'm7.ruins.province', {
        province: localizeM6ProvinceId(String(ruin.provinceId)),
      }, 'm7-ruin-province');
      const status = makeText('p', 'm7.ruins.status', {
        status: localizeM7RuinStatus(ruin.status),
      }, 'm7-ruin-status');
      const ward = makeText('p', 'm7.ruins.ward', {
        value: ruin.wardBroken ? localizeM7Text('m7.ruins.wardBroken') : localizeM7Text('m7.ruins.wardIntact'),
      }, 'm7-ruin-ward');
      const exploration = makeText('p', 'm7.ruins.exploration', {
        used: ruin.explorationCount,
        max: ruin.maxExplorations,
      }, 'm7-ruin-exploration');
      const erosion = makeText('p', 'm7.ruins.erosion', {
        months: ruin.erosionMonths,
        collapse: ruin.erosionCollapseMonths,
      }, 'm7-ruin-erosion');
      const held = makeText('p', 'm7.ruins.heldArtifact', {
        artifact: ruin.heldArtifactId === null
          ? localizeM7Text('m7.text.none')
          : artifactName(data, String(ruin.heldArtifactId)),
      }, 'm7-ruin-held');
      const remaining = makeText('p', 'm7.ruins.remainingRelic', {
        artifact: ruin.remainingRelicBlueprintId === null
          ? localizeM7Text('m7.text.none')
          : localizeM7ArtifactName(ruin.remainingRelicBlueprintId),
      }, 'm7-ruin-remaining');
      const approach = state.ruinApproach[ruinId] ?? 'cautious';
      const approachSelect = makeSelect(
        'm7-ruin-approach',
        (['cautious', 'bold'] as const).map((value) => ({ value, label: localizeM7Approach(value) })),
        approach,
        (value) => {
          state.ruinApproach[ruinId] = value;
          render();
        },
        { ruinId },
      );
      const availability = m7ExploreRuinAvailability(data, ruinId, approach, currentFlags);
      const exploreButton = makeButton('m7.ruins.explore', 'm7-ruin-explore');
      exploreButton.dataset.ruinId = ruinId;
      exploreButton.disabled = !availability.enabled;
      const reasonId = domId('m7-ruin-reason', ruinId);
      const reason = el('p');
      reason.className = 'action-reason m6-reason';
      reason.dataset.testid = 'm7-ruin-reason';
      reason.dataset.ruinId = ruinId;
      reason.setAttribute('id', reasonId);
      reason.textContent = availability.enabled ? '' : availability.reason;
      exploreButton.setAttribute('aria-describedby', reasonId);
      exploreButton.addEventListener('click', () => {
        const latest = m7ExploreRuinAvailability(state.data, ruinId, approach, flags());
        if (!latest.enabled) return;
        void runNonAdvanceCommand('explore_ruin', (input) => buildM7ExploreRuinCommand({
          ...input,
          ruinId,
          approach: approach === 'bold' ? 'bold' : 'cautious',
        }));
      });
      row.append(
        name, province, status, ward, exploration, erosion, held, remaining,
        field('m7.ruins.approachLabel', approachSelect), exploreButton, reason,
      );
      return row;
    });
    ruinsList.replaceChildren(...rows);
  }

  function renderArtifacts(data: M7ViewData, currentFlags: M7ActionFlags): void {
    const actorId = livingActorId(data);
    const recipientOptions = m7RecipientOptions(data, actorId);
    const rows = data.artifacts.map((artifact) => {
      const artifactId = String(artifact.artifactId);
      const row = el('div');
      row.className = 'm6-block';
      row.dataset.testid = 'm7-artifact-row';
      row.dataset.artifactId = artifactId;
      row.dataset.blueprintId = String(artifact.blueprintId);
      const name = el('strong');
      name.dataset.testid = 'm7-artifact-name';
      name.textContent = localizeM7ArtifactName(artifact.blueprintId);
      const status = makeText('p', 'm7.artifacts.status', {
        status: localizeM7ArtifactStatus(artifact.status),
      }, 'm7-artifact-status');
      const holder = makeText('p', 'm7.artifacts.holder', {
        holder: m7RefLabel(data.state, artifact.holder),
      }, 'm7-artifact-holder');
      const band = makeText('p', 'm7.artifacts.band', { band: artifact.bandBP }, 'm7-artifact-band');
      const capability = makeText('p', 'm7.artifacts.capability', {
        capability: localizeM7CapabilityName(artifact.capability),
      }, 'm7-artifact-capability');
      const provenanceLabel = makeText('p', 'm7.artifacts.provenance');
      provenanceLabel.className = 'm6-table-label';
      const provenanceList = el('ul');
      provenanceList.className = 'm6-list';
      provenanceList.dataset.testid = 'm7-artifact-provenance';
      if (artifact.provenance.length === 0) {
        provenanceList.append(makeText('li', 'm7.artifacts.provenanceEmpty'));
      } else {
        for (const entry of artifact.provenance) {
          const item = makeText('li', 'm7.artifacts.provenanceEntry', {
            month: entry.monthIndex,
            kind: localizeM7ProvenanceKind(entry.kind),
            from: m7RefLabel(data.state, entry.fromRef),
            to: m7RefLabel(data.state, entry.toRef),
          }, 'm7-provenance-entry');
          provenanceList.append(item);
        }
      }
      const recipientId = state.artifactRecipient[artifactId] ?? recipientOptions[0]?.value ?? '';
      const recipientSelect = makeSelect(
        'm7-artifact-recipient',
        recipientOptions.length === 0
          ? [{ value: '', label: localizeM7Text('m7.artifacts.recipientNone') }]
          : recipientOptions,
        recipientId,
        (value) => {
          state.artifactRecipient[artifactId] = value;
          render();
        },
        { artifactId },
      );
      const availability = m7TransferArtifactAvailability(data, artifactId, recipientId, currentFlags);
      const giftButton = makeButton('m7.artifacts.gift', 'm7-artifact-gift');
      giftButton.dataset.artifactId = artifactId;
      giftButton.disabled = !availability.enabled;
      const reasonId = domId('m7-artifact-reason', artifactId);
      const reason = el('p');
      reason.className = 'action-reason m6-reason';
      reason.dataset.testid = 'm7-artifact-reason';
      reason.dataset.artifactId = artifactId;
      reason.setAttribute('id', reasonId);
      reason.textContent = availability.enabled ? '' : availability.reason;
      giftButton.setAttribute('aria-describedby', reasonId);
      giftButton.addEventListener('click', () => {
        const latest = m7TransferArtifactAvailability(state.data, artifactId, recipientId, flags());
        if (!latest.enabled) return;
        void runNonAdvanceCommand('transfer_artifact', (input) => buildM7TransferArtifactCommand({
          ...input,
          artifactId,
          recipientCharacterId: recipientId,
        }));
      });
      row.append(
        name, status, holder, band, capability, provenanceLabel, provenanceList,
        field('m7.artifacts.recipientLabel', recipientSelect), giftButton, reason,
      );
      return row;
    });
    artifactsList.replaceChildren(...rows);
  }

  function renderCreatures(data: M7ViewData, currentFlags: M7ActionFlags): void {
    const rows = data.creatures.map((creature) => {
      const creatureId = String(creature.creatureId);
      const row = el('div');
      row.className = 'm6-block';
      row.dataset.testid = 'm7-creature-row';
      row.dataset.creatureId = creatureId;
      row.dataset.speciesId = String(creature.speciesId);
      const name = el('strong');
      name.dataset.testid = 'm7-creature-name';
      name.textContent = localizeM7CreatureName(creature.speciesId);
      const habitat = makeText('p', 'm7.creatures.habitat', {
        province: localizeM6ProvinceId(String(creature.provinceId)),
      }, 'm7-creature-habitat');
      const might = makeText('p', 'm7.creatures.might', { might: creature.mightBP }, 'm7-creature-might');
      const status = makeText('p', 'm7.creatures.status', {
        status: localizeM7CreatureStatus(creature.status),
      }, 'm7-creature-status');
      const goalTexts = creature.goals.map((goal) => {
        let target = '';
        if (goal.targetRef !== null) {
          const targetId = goal.targetRef.id === null ? '' : String(goal.targetRef.id);
          if (goal.targetRef.kind === 'character') {
            target = localizeM7Text('m7.creatures.goalTargetCharacter', {
              name: m7CharacterDisplayName(data.state, targetId),
            });
          } else if (goal.targetRef.kind === 'ruin') {
            target = localizeM7Text('m7.creatures.goalTargetRuin', {
              ruin: ruinName(data, targetId),
            });
          }
        }
        const base = target.length > 0
          ? localizeM7Text('m7.creatures.goalEntry', { kind: localizeM7GoalKind(goal.kind), target })
          : localizeM7Text('m7.creatures.goalEntryNoTarget', { kind: localizeM7GoalKind(goal.kind) });
        return goal.expiresMonthIndex === null
          ? base
          : `${base} ${localizeM7Text('m7.creatures.goalExpires', { month: goal.expiresMonthIndex })}`;
      });
      const goals = makeText('p', 'm7.creatures.goals', {
        goals: goalTexts.length > 0
          ? goalTexts.join(localizeM7Text('m7.text.listSeparator'))
          : localizeM7Text('m7.creatures.goalsNone'),
      }, 'm7-creature-goals');
      const memoryTexts = creature.memory.map((entry) => {
        let who = '';
        if (entry.characterId !== null) {
          who = localizeM7Text('m7.creatures.memoryWhoCharacter', {
            name: m7CharacterDisplayName(data.state, entry.characterId),
          });
        } else if (entry.settlementId !== null) {
          who = localizeM7Text('m7.creatures.memoryWhoSettlement', {
            settlement: localizeM6SettlementId(String(entry.settlementId)),
          });
        }
        return localizeM7Text('m7.creatures.memoryEntry', {
          month: entry.monthIndex,
          kind: localizeM7MemoryKind(entry.kind),
          who,
        });
      });
      const memory = makeText('p', 'm7.creatures.memory', {
        memory: memoryTexts.length > 0
          ? memoryTexts.join(localizeM7Text('m7.text.roleJoiner'))
          : localizeM7Text('m7.creatures.memoryNone'),
      }, 'm7-creature-memory');
      const obligationTexts = creature.obligations.map((obligation) => obligation.dueMonthIndex === null
        ? localizeM7Text('m7.creatures.obligationNoDue', {
          pact: localizeM7PactSerialName(obligation.pactId),
          kind: localizeM7ObligationKind(obligation.kind),
        })
        : localizeM7Text('m7.creatures.obligationEntry', {
          pact: localizeM7PactSerialName(obligation.pactId),
          kind: localizeM7ObligationKind(obligation.kind),
          month: obligation.dueMonthIndex,
        }));
      const obligations = makeText('p', 'm7.creatures.obligations', {
        obligations: obligationTexts.length > 0
          ? obligationTexts.join(localizeM7Text('m7.text.roleJoiner'))
          : localizeM7Text('m7.creatures.obligationsNone'),
      }, 'm7-creature-obligations');
      const approach = state.creatureApproach[creatureId] ?? 'drive_off';
      const approachSelect = makeSelect(
        'm7-creature-approach',
        (['drive_off', 'slay'] as const).map((value) => ({ value, label: localizeM7ConfrontApproach(value) })),
        approach,
        (value) => {
          state.creatureApproach[creatureId] = value;
          render();
        },
        { creatureId },
      );
      const availability = m7ConfrontCreatureAvailability(data, creatureId, approach, currentFlags);
      const confrontButton = makeButton('m7.creatures.confront', 'm7-creature-confront');
      confrontButton.dataset.creatureId = creatureId;
      confrontButton.disabled = !availability.enabled;
      const reasonId = domId('m7-creature-reason', creatureId);
      const reason = el('p');
      reason.className = 'action-reason m6-reason';
      reason.dataset.testid = 'm7-creature-reason';
      reason.dataset.creatureId = creatureId;
      reason.setAttribute('id', reasonId);
      reason.textContent = availability.enabled ? '' : availability.reason;
      confrontButton.setAttribute('aria-describedby', reasonId);
      confrontButton.addEventListener('click', () => {
        const latest = m7ConfrontCreatureAvailability(state.data, creatureId, approach, flags());
        if (!latest.enabled) return;
        void runNonAdvanceCommand('confront_creature', (input) => buildM7ConfrontCreatureCommand({
          ...input,
          creatureId,
          approach: approach === 'slay' ? 'slay' : 'drive_off',
        }));
      });
      row.append(name, habitat, might, status, goals, memory, obligations);
      if (creature.cooldownUntilMonthIndex !== null) {
        row.append(makeText('p', 'm7.creatures.cooldown', {
          month: creature.cooldownUntilMonthIndex,
        }, 'm7-creature-cooldown'));
      }
      row.append(field('m7.creatures.approachLabel', approachSelect), confrontButton, reason);
      return row;
    });
    creaturesList.replaceChildren(...rows);
  }

  function renderOfferControls(data: M7ViewData, currentFlags: M7ActionFlags): void {
    const kind = state.pactKind;
    const kindSelect = makeSelect(
      'm7-pact-kind',
      M7_PACT_KINDS.map((value) => ({ value, label: localizeM7PactKindName(value) })),
      kind,
      (value) => {
        state.pactKind = value as M7PactKind;
        normalizeSelections();
        render();
      },
    );
    const patronOptions = m7PactPatronOptions(data, kind);
    if (!patronOptions.some((option) => option.value === state.pactPatron)) {
      state.pactPatron = patronOptions[0]?.value ?? '';
    }
    const patronSelect = makeSelect(
      'm7-pact-patron',
      patronOptions.length === 0
        ? [{ value: '', label: localizeM7Text('m7.pacts.patronNone') }]
        : patronOptions,
      state.pactPatron,
      (value) => {
        state.pactPatron = value;
        render();
      },
    );
    const settlementOptions = m7SettlementOptions(data);
    const settlementSelect = makeSelect(
      'm7-pact-settlement',
      settlementOptions.length === 0
        ? [{ value: '', label: localizeM7Text('m7.pacts.settlementNone') }]
        : settlementOptions,
      state.pactSettlement,
      (value) => {
        state.pactSettlement = value;
        render();
      },
    );
    const patronKind = m7PactPatronKind(kind);
    const availability = m7OfferPactAvailability(
      data,
      kind,
      { kind: patronKind, id: state.pactPatron },
      state.pactSettlement,
      currentFlags,
    );
    const offerButton = makeButton('m7.pacts.offer', 'm7-pact-offer');
    offerButton.disabled = !availability.enabled;
    const reason = el('p');
    reason.className = 'action-reason m6-reason';
    reason.dataset.testid = 'm7-pact-offer-reason';
    reason.setAttribute('id', 'm7-pact-offer-reason');
    reason.textContent = availability.enabled ? '' : availability.reason;
    offerButton.setAttribute('aria-describedby', 'm7-pact-offer-reason');
    offerButton.addEventListener('click', () => {
      const latest = m7OfferPactAvailability(
        state.data,
        kind,
        { kind: patronKind, id: state.pactPatron },
        state.pactSettlement,
        flags(),
      );
      if (!latest.enabled) return;
      void runNonAdvanceCommand('offer_pact', (input) => buildM7OfferPactCommand({
        ...input,
        kind,
        patronRef: { kind: patronKind, id: state.pactPatron },
        settlementId: state.pactSettlement,
      }));
    });
    offerControls.replaceChildren(
      makeText('h3', 'm7.pacts.offerHeading'),
      field('m7.pacts.kindLabel', kindSelect),
      field('m7.pacts.patronLabel', patronSelect),
      field('m7.pacts.settlementLabel', settlementSelect),
      offerButton,
      reason,
    );
  }

  function renderPacts(data: M7ViewData, currentFlags: M7ActionFlags): void {
    if (data.pacts.length === 0) {
      pactsList.replaceChildren(makeText('p', 'm7.pacts.empty', undefined, 'm7-pacts-empty'));
    } else {
      const rows = data.pacts.map((pact) => {
        const pactId = String(pact.pactId);
        const row = el('div');
        row.className = 'm6-block';
        row.dataset.testid = 'm7-pact-row';
        row.dataset.pactId = pactId;
        const serial = el('strong');
        serial.dataset.testid = 'm7-pact-serial';
        serial.textContent = localizeM7PactSerialName(pact.pactId);
        const title = makeText('p', 'm7.pacts.title', {
          kind: localizeM7PactKindName(pact.kind),
          patron: m7PatronLabel(data.state, pact.patronRef),
        }, 'm7-pact-title');
        const partner = makeText('p', 'm7.pacts.partner', {
          name: m7CharacterDisplayName(data.state, String(pact.partnerCharacterId)),
        }, 'm7-pact-partner');
        const settlement = makeText('p', 'm7.pacts.settlement', {
          settlement: localizeM6SettlementId(String(pact.settlementId)),
        }, 'm7-pact-settlement-info');
        const tithe = makeText('p', 'm7.pacts.tithe', {
          resource: localizeM7TitheResource(pact.titheResourceId),
          amount: pact.titheAmount,
        }, 'm7-pact-tithe');
        const breach = makeText('p', 'm7.pacts.breach', {
          count: pact.breachCount,
          limit: M7_PACT_BREACH_LIMIT,
        }, 'm7-pact-breach');
        const term = makeText('p', 'm7.pacts.term', {
          started: pact.startedMonthIndex,
          expires: pact.expiresMonthIndex,
          months: pact.termMonths,
        }, 'm7-pact-term');
        const trigger = makeText('p', 'm7.pacts.trigger', {
          trigger: localizeM7Trigger(pact.trigger),
        }, 'm7-pact-trigger');
        const grant = pact.breachCount === 0
          ? makeText('p', 'm7.pacts.grant', { bp: pact.operativeGrantBP }, 'm7-pact-grant')
          : makeText('p', 'm7.pacts.grantSuspended', undefined, 'm7-pact-grant');
        const availability = m7BreakPactAvailability(data, pactId, currentFlags);
        const breakButton = makeButton('m7.pacts.break', 'm7-pact-break');
        breakButton.dataset.pactId = pactId;
        breakButton.disabled = !availability.enabled;
        const reasonId = domId('m7-pact-break-reason', pactId);
        const reason = el('p');
        reason.className = 'action-reason m6-reason';
        reason.dataset.testid = 'm7-pact-break-reason';
        reason.dataset.pactId = pactId;
        reason.setAttribute('id', reasonId);
        reason.textContent = availability.enabled ? '' : availability.reason;
        breakButton.setAttribute('aria-describedby', reasonId);
        breakButton.addEventListener('click', () => {
          const latest = m7BreakPactAvailability(state.data, pactId, flags());
          if (!latest.enabled) return;
          void runNonAdvanceCommand('break_pact', (input) => buildM7BreakPactCommand({ ...input, pactId }));
        });
        row.append(serial, title, partner, settlement, tithe, breach, term, trigger, grant, breakButton, reason);
        return row;
      });
      pactsList.replaceChildren(...rows);
    }
    renderOfferControls(data, currentFlags);
  }

  function renderRealms(data: M7ViewData, currentFlags: M7ActionFlags): void {
    const rows = data.realms.map((realm) => {
      const realmId = String(realm.realmId);
      const row = el('div');
      row.className = 'm6-block';
      row.dataset.testid = 'm7-realm-row';
      row.dataset.realmId = realmId;
      row.dataset.blueprintId = String(realm.blueprintId);
      const name = el('strong');
      name.dataset.testid = 'm7-realm-name';
      name.textContent = localizeM7RealmName(realm.blueprintId);
      const gate = makeText('p', 'm7.realms.gate', {
        ruin: ruinName(data, String(realm.gateRuinId)),
      }, 'm7-realm-gate');
      const status = makeText('p', 'm7.realms.status', {
        status: localizeM7RealmStatus(realm.status),
      }, 'm7-realm-status');
      const visitor = makeText('p', 'm7.realms.visitor', {
        visitor: realm.visitorCharacterId === null
          ? localizeM7Text('m7.text.none')
          : m7CharacterDisplayName(data.state, String(realm.visitorCharacterId)),
      }, 'm7-realm-visitor');
      const stay = makeText('p', 'm7.realms.stay', {
        months: realm.monthsInside,
        max: realm.maxStayMonths,
      }, 'm7-realm-stay');
      const trials = makeText('p', 'm7.realms.trials', {
        passes: realm.trialPasses,
        required: realm.trialsToBlessing,
        fails: realm.fails,
        maxFails: realm.maxFails,
      }, 'm7-realm-trials');
      const hiddenValue = realm.hiddenRelicBlueprintId === null
        ? localizeM7Text('m7.realms.hiddenRelicNone')
        : realm.hiddenRelicAvailable
          ? localizeM7Text('m7.realms.hiddenRelicAvailable', {
            artifact: localizeM7ArtifactName(realm.hiddenRelicBlueprintId),
          })
          : localizeM7Text('m7.realms.hiddenRelicGranted', {
            artifact: localizeM7ArtifactName(realm.hiddenRelicBlueprintId),
          });
      const hidden = makeText('p', 'm7.realms.hiddenRelic', { value: hiddenValue }, 'm7-realm-hidden-relic');

      const enterAvailability = m7EnterRealmAvailability(data, realmId, currentFlags);
      const enterButton = makeButton('m7.realms.enter', 'm7-realm-enter');
      enterButton.dataset.realmId = realmId;
      enterButton.disabled = !enterAvailability.enabled;
      const enterReasonId = domId('m7-realm-enter-reason', realmId);
      const enterReason = el('p');
      enterReason.className = 'action-reason m6-reason';
      enterReason.dataset.testid = 'm7-realm-enter-reason';
      enterReason.dataset.realmId = realmId;
      enterReason.setAttribute('id', enterReasonId);
      enterReason.textContent = enterAvailability.enabled ? '' : enterAvailability.reason;
      enterButton.setAttribute('aria-describedby', enterReasonId);
      enterButton.addEventListener('click', () => {
        const latest = m7EnterRealmAvailability(state.data, realmId, flags());
        if (!latest.enabled) return;
        void runNonAdvanceCommand('enter_realm', (input) => buildM7EnterRealmCommand({ ...input, realmId }));
      });

      const leaveAvailability = m7LeaveRealmAvailability(data, realmId, currentFlags);
      const leaveButton = makeButton('m7.realms.leave', 'm7-realm-leave');
      leaveButton.dataset.realmId = realmId;
      leaveButton.disabled = !leaveAvailability.enabled;
      const leaveReasonId = domId('m7-realm-leave-reason', realmId);
      const leaveReason = el('p');
      leaveReason.className = 'action-reason m6-reason';
      leaveReason.dataset.testid = 'm7-realm-leave-reason';
      leaveReason.dataset.realmId = realmId;
      leaveReason.setAttribute('id', leaveReasonId);
      leaveReason.textContent = leaveAvailability.enabled ? '' : leaveAvailability.reason;
      leaveButton.setAttribute('aria-describedby', leaveReasonId);
      leaveButton.addEventListener('click', () => {
        const latest = m7LeaveRealmAvailability(state.data, realmId, flags());
        if (!latest.enabled) return;
        void runNonAdvanceCommand('leave_realm', (input) => buildM7LeaveRealmCommand({ ...input, realmId }));
      });

      row.append(name, gate, status, visitor, stay, trials);
      if (realm.trapMonths > 0) {
        row.append(makeText('p', 'm7.realms.trapped', { months: realm.trapMonths }, 'm7-realm-trapped'));
      }
      row.append(hidden, enterButton, enterReason, leaveButton, leaveReason);
      return row;
    });
    realmsList.replaceChildren(...rows);
  }

  function renderBreakthroughs(data: M7ViewData): void {
    const content: HTMLElement[] = [];
    if (data.breakthroughs.records.length === 0) {
      content.push(makeText('p', 'm7.breakthroughs.empty', undefined, 'm7-breakthroughs-empty'));
    } else {
      for (const record of data.breakthroughs.records) {
        const row = el('div');
        row.className = 'm6-block';
        row.dataset.testid = 'm7-breakthrough-row';
        row.dataset.breakthroughId = String(record.breakthroughId);
        row.dataset.characterId = String(record.characterId);
        const title = makeText('p', 'm7.breakthroughs.row', {
          label: localizeM7BreakthroughSerialName(record.breakthroughId),
          name: m7CharacterDisplayName(data.state, String(record.characterId)),
          path: localizeM7PathName(record.pathId),
        }, 'm7-breakthrough-title');
        const status = makeText('p', 'm7.breakthroughs.status', {
          status: localizeM7AwakenedStatus(record.status),
        }, 'm7-breakthrough-status');
        const achieved = makeText('p', 'm7.breakthroughs.achieved', {
          month: record.achievedMonthIndex,
        }, 'm7-breakthrough-achieved');
        const wear = makeText('p', 'm7.breakthroughs.wear', {
          wear: record.wearMonths,
          decay: record.decayStartMonths,
        }, 'm7-breakthrough-wear');
        const effective = makeText('p', 'm7.breakthroughs.effective', {
          bp: record.effectiveTierBonusBP,
        }, 'm7-breakthrough-effective');
        row.append(title, status, achieved, wear, effective);
        if (record.endedMonthIndex !== null && record.endReason !== null) {
          row.append(makeText('p', 'm7.breakthroughs.ended', {
            month: record.endedMonthIndex,
            reason: localizeM7EndReason(record.endReason),
          }, 'm7-breakthrough-ended'));
        }
        content.push(row);
      }
    }

    const escalation = el('div');
    escalation.className = 'm6-block';
    escalation.dataset.testid = 'm7-escalation';
    escalation.append(makeText('h3', 'm7.breakthroughs.escalationHeading'));
    const controlledId = data.state.politics.controlledCharacterId === null
      ? null
      : String(data.state.politics.controlledCharacterId);
    const orderedIds: string[] = [];
    if (controlledId !== null) orderedIds.push(controlledId);
    for (const record of data.breakthroughs.records) {
      const id = String(record.characterId);
      if (!orderedIds.includes(id)) orderedIds.push(id);
    }
    for (const characterId of orderedIds) {
      const breakdown = data.breakthroughs.escalations.find((entry) => String(entry.characterId) === characterId);
      if (breakdown === undefined) continue;
      escalation.append(makeText('p', 'm7.breakthroughs.escalationRow', {
        name: m7CharacterDisplayName(data.state, characterId),
        total: breakdown.totalBP,
        cap: breakdown.capBP,
        awakened: breakdown.awakenedBonusBP,
        artifact: breakdown.artifactBP,
        pact: breakdown.pactGrantBP,
      }, 'm7-escalation-row'));
    }
    escalation.append(makeText('p', 'm7.breakthroughs.escalationCapHint', {
      awakenedCap: M7_ESCALATION_CAP_BP,
      nonAwakenedCap: M7_NON_AWAKENED_CAP_BP,
    }, 'm7-escalation-cap-hint'));
    escalation.append(makeText('p', 'm7.breakthroughs.rules', {
      maxBeings: data.breakthroughs.maxAwakenedBeings,
      decay: M7_AWAKENED_DECAY_START_MONTHS,
      end: M7_AWAKENED_END_MONTHS,
    }, 'm7-breakthrough-rules'));
    content.push(escalation);
    breakthroughsContent.replaceChildren(...content);
  }

  function renderCharacter(data: M7ViewData): void {
    const select = makeSelect(
      'm7-character-select',
      data.state.characters.map((character) => ({
        value: String(character.characterId),
        label: m7CharacterDisplayName(data.state, String(character.characterId)),
      })),
      state.characterId,
      (value) => {
        state.characterId = value;
        render();
      },
    );
    const name = el('p');
    name.dataset.testid = 'm7-character-name';
    name.textContent = m7CharacterDisplayName(data.state, state.characterId === '' ? null : state.characterId);
    const inspection = m7CharacterInspector(data, state.characterId);
    const artifacts = makeText('p', 'm7.character.artifacts', { value: inspection.artifacts }, 'm7-character-artifacts');
    const awakened = makeText('p', 'm7.character.awakened', { value: inspection.awakened }, 'm7-character-awakened');
    const realmVisitor = makeText('p', 'm7.character.realmVisitor', { value: inspection.realmVisitor }, 'm7-character-realm');
    const pactPartner = makeText('p', 'm7.character.pactPartner', { value: inspection.pactPartner }, 'm7-character-pact');
    characterContent.replaceChildren(
      field('m7.character.selectLabel', select),
      name, artifacts, awakened, realmVisitor, pactPartner,
    );
  }

  function renderHistory(data: M7ViewData): void {
    const events = [...data.state.events]
      .sort((left, right) => right.sequence - left.sequence)
      .slice(0, 200);
    if (events.length === 0) {
      const row = el('tr');
      row.append(makeText('td', 'm7.history.empty'));
      historyBody.replaceChildren(row);
      return;
    }
    const naming = m7EventNamingFor(data.state);
    const rows = events.map((event) => {
      const row = el('tr');
      row.dataset.testid = 'm7-history-row';
      row.dataset.type = event.type;
      row.dataset.sequence = String(event.sequence);
      const sequence = el('td');
      sequence.textContent = String(event.sequence);
      const month = el('td');
      month.textContent = String(event.monthIndex);
      const eventCell = el('td');
      eventCell.dataset.testid = 'm7-history-event';
      eventCell.textContent = m7EventSummary(event as M7ArchiveEvent, naming);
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
    cancelAdvanceReason.textContent = state.advancing ? '' : localizeM7Text('m7.reason.cancelNotRunning');
    exportOutput.textContent = state.exportText;
    const data = state.data;
    const currentFlags = flags();
    const worldAvailability = m7WorldActionAvailability(data, currentFlags);
    saveButton.disabled = !worldAvailability.enabled;
    exportButton.disabled = !worldAvailability.enabled;
    importButton.disabled = !worldAvailability.enabled;
    worldActionReason.textContent = worldAvailability.enabled ? '' : worldAvailability.reason;
    const advanceAvailability = m7AdvanceAvailability(data, currentFlags);
    advanceButton.disabled = !advanceAvailability.enabled;
    advanceReason.textContent = advanceAvailability.enabled ? '' : advanceAvailability.reason;
    replaceSelectOptions(
      birthTemplateSelect,
      m7BirthTemplateOptions().map((template) => ({ value: template.templateId, label: template.label })),
      state.birthTemplateId,
    );
    replaceSelectOptions(
      birthLocationSelect,
      m7BirthLocationOptions(state.birthTemplateId),
      state.birthLocationId,
    );
    const birthAvailability = m7CreateBirthAvailability(data, state.birthTemplateId, state.birthLocationId, currentFlags);
    birthButton.disabled = !birthAvailability.enabled;
    birthReason.textContent = birthAvailability.enabled ? '' : birthAvailability.reason;
    if (!data) {
      worldSummary.textContent = localizeM7Text('m7.status.loading');
      worldControlled.textContent = localizeM7Text('m7.world.controlled', { name: localizeM7Text('m7.text.none') });
      ruinsList.replaceChildren();
      artifactsList.replaceChildren();
      creaturesList.replaceChildren();
      pactsList.replaceChildren();
      offerControls.replaceChildren();
      realmsList.replaceChildren();
      breakthroughsContent.replaceChildren();
      characterContent.replaceChildren();
      historyBody.replaceChildren();
      return;
    }
    worldSummary.textContent = localizeM7Text('m7.world.summary', {
      month: data.state.clock.monthIndex,
      revision: data.state.revision,
    });
    worldControlled.textContent = localizeM7Text('m7.world.controlled', {
      name: m7CharacterDisplayName(data.state, data.state.politics.controlledCharacterId),
    });
    renderRuins(data, currentFlags);
    renderArtifacts(data, currentFlags);
    renderCreatures(data, currentFlags);
    renderPacts(data, currentFlags);
    renderRealms(data, currentFlags);
    renderBreakthroughs(data);
    renderCharacter(data);
    renderHistory(data);
  }

  root.replaceChildren(view);
  render();

  void (async () => {
    try {
      const data = await m7FetchViewData(client, initialState);
      state.data = data;
      normalizeSelections();
      state.status = { tone: 'good', text: localizeM7Text('m7.status.ready') };
    } catch (error) {
      state.status = {
        tone: 'bad',
        text: localizeM7Text('m7.status.loadFailed', { message: describeM7Error(error) }),
      };
    }
    if (!disposed) render();
  })();

  return () => {
    disposed = true;
  };
}
