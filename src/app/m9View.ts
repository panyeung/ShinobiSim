import type { M9WorldListItem } from '../persistence/m9Store';
import { hashM9WorldState } from '../simulation/core/m9State';
import type { M9WorldState } from '../simulation/core/m9Types';
import {
  M9_RULE_COMPARISON_OPS,
  M9_RULE_TRIGGER_EVENT_TYPES,
  type M9Capability,
  type M9Effect,
  type M9Predicate,
  type M9RuleComparisonOp,
  type M9RuleEffectKind,
  type M9RulePredicateKind,
} from '../simulation/rules/types';
import { base64ToBytes, isM9CreateCancelled } from '../workers/m9Protocol';
import {
  M9_ADVANCE_MONTH_OPTIONS,
  M9_FALLBACK_LABEL_RESOLVER,
  buildM9AdvanceCommand,
  m9AdvanceMonthOptions,
  m9BusyAvailability,
  m9CharacterRulesView,
  m9CommandId,
  m9FetchExtensions,
  m9FetchWorldRules,
  m9FileToBase64,
  m9RuleHistoryRows,
  m9RulesOverviewView,
  m9ScenarioCreateAvailability,
  m9ShortHash,
  m9ValidationLines,
  m9WorldAdvanceAvailability,
  m9WorldExportAvailability,
  m9WorldImportAvailability,
  m9WorldSaveAvailability,
  type M9ActionFlags,
  type M9Availability,
  type M9CharacterRulesView,
  type M9ClientPort,
  type M9ExtensionsData,
  type M9LabelResolver,
  type M9ModViewRow,
  type M9RulesOverviewView,
  type M9ScenarioViewRow,
  type M9Scope,
  type M9WorldRulesData,
} from './m9App';
import {
  M9_EDITOR_CAPABILITIES,
  M9_EDITOR_EFFECT_KINDS,
  M9_EDITOR_PREDICATE_KINDS,
  exportM9EditorDraft,
  m9EditorBuildEffect,
  m9EditorBuildPredicate,
  m9EditorEffectReferenceKind,
  m9EditorLabelsFor,
  m9EditorPredicateReferenceKind,
  m9EditorPredicateReferenceOptional,
  m9EditorPreview,
  m9EditorQualify,
  m9EditorReferenceOptions,
  m9EditorTriggerFromValue,
  runM9EditorSandbox,
  validateM9EditorDraft,
  type M9EditorChoiceDraft,
  type M9EditorDraft,
  type M9EditorEffectInput,
  type M9EditorMeterDraft,
  type M9EditorOptionSpec,
  type M9EditorPredicateInput,
  type M9EditorReferenceKind,
  type M9EditorRuleDraft,
  type M9EditorSandboxReport,
  type M9EditorScenarioDraft,
  type M9EditorTraitDraft,
} from './m9Editor';
import { describeM9Error, localizeM9ErrorCode, localizeM9Text, type M9UiTextKey } from './m9Localization';

type Tone = 'idle' | 'good' | 'bad' | 'warn';

export interface M9ViewOptions {
  readonly onBack: () => void;
  readonly downloadFile?: (fileName: string, bytes: Uint8Array) => void;
}

interface ButtonWithReason {
  readonly button: HTMLButtonElement;
  readonly reason: HTMLElement;
}

interface ModRowController {
  readonly mod: M9ModViewRow;
  readonly toggle: ButtonWithReason;
  readonly exportButton: ButtonWithReason;
  readonly remove: ButtonWithReason;
}

interface ScenarioRowController {
  readonly scenario: M9ScenarioViewRow;
  readonly create: ButtonWithReason;
}

interface StoredRowController {
  readonly open: ButtonWithReason;
}

interface TraitRowController {
  readonly root: HTMLElement;
  readonly defName: HTMLInputElement;
  readonly label: HTMLInputElement;
  readonly remove: ButtonWithReason;
}

interface MeterRowController {
  readonly root: HTMLElement;
  readonly defName: HTMLInputElement;
  readonly label: HTMLInputElement;
  readonly min: HTMLInputElement;
  readonly max: HTMLInputElement;
  readonly initial: HTMLInputElement;
  readonly remove: ButtonWithReason;
}

interface TextRowController {
  readonly root: HTMLElement;
  readonly key: HTMLInputElement;
  readonly value: HTMLInputElement;
  readonly remove: ButtonWithReason;
}

interface ConditionRowController {
  readonly root: HTMLElement;
  readonly kind: HTMLSelectElement;
  readonly op: HTMLSelectElement;
  readonly value: HTMLInputElement;
  readonly ref: HTMLSelectElement;
  readonly negate: HTMLInputElement;
  readonly remove: ButtonWithReason;
}

interface EffectRowController {
  readonly root: HTMLElement;
  readonly kind: HTMLSelectElement;
  readonly ref: HTMLSelectElement;
  readonly delta: HTMLInputElement;
  readonly remove: ButtonWithReason;
}

interface ChoiceRowController {
  readonly root: HTMLElement;
  readonly choiceId: HTMLInputElement;
  readonly label: HTMLInputElement;
  readonly needBP: HTMLInputElement;
  readonly costBP: HTMLInputElement;
  readonly costMeter: HTMLSelectElement;
  readonly costAmount: HTMLInputElement;
  readonly effectsContainer: HTMLElement;
  readonly effectRows: EffectRowController[];
  readonly remove: ButtonWithReason;
}

interface WorldContext {
  readonly scope: M9Scope;
  readonly state: M9WorldState;
  readonly rules: M9WorldRulesData;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  return document.createElement(tag);
}

function makeText(
  tag: 'p' | 'span' | 'div' | 'h1' | 'h2' | 'h3' | 'li' | 'strong',
  text: string,
  testId?: string,
  className?: string,
): HTMLElement {
  const node = el(tag);
  node.textContent = text;
  if (testId !== undefined) node.dataset.testid = testId;
  if (className !== undefined) node.className = className;
  return node;
}

function makeButton(text: string, testId: string): HTMLButtonElement {
  const button = el('button');
  button.type = 'button';
  button.dataset.testid = testId;
  button.textContent = text;
  return button;
}

function makeInput(testId: string, value: string, type: 'text' | 'number' = 'text'): HTMLInputElement {
  const input = el('input');
  input.type = type;
  input.dataset.testid = testId;
  input.value = value;
  input.autocomplete = 'off';
  return input;
}

function makeCheckbox(testId: string, checked: boolean): HTMLInputElement {
  const input = el('input');
  input.type = 'checkbox';
  input.dataset.testid = testId;
  input.checked = checked;
  return input;
}

function writeSelectOptions(
  select: HTMLSelectElement,
  options: readonly M9EditorOptionSpec[],
  preferred: string,
): void {
  select.replaceChildren(...options.map((option) => {
    const node = el('option');
    node.value = option.value;
    node.textContent = option.label;
    return node;
  }));
  select.value = options.some((option) => option.value === preferred)
    ? preferred
    : options[0]?.value ?? '';
}

function makeSelect(testId: string, options: readonly M9EditorOptionSpec[], value: string): HTMLSelectElement {
  const select = el('select');
  select.dataset.testid = testId;
  writeSelectOptions(select, options, value);
  return select;
}

function field(label: string, control: HTMLElement): HTMLElement {
  const wrapper = el('label');
  wrapper.className = 'm6-field';
  const caption = el('span');
  caption.textContent = label;
  wrapper.append(caption, control);
  return wrapper;
}

function makeActionButton(text: string, testId: string, reasonId: string): ButtonWithReason {
  const button = makeButton(text, testId);
  button.setAttribute('aria-describedby', reasonId);
  const reason = el('p');
  reason.className = 'action-reason m6-reason';
  reason.setAttribute('id', reasonId);
  reason.dataset.testid = `${testId}-reason`;
  return { button, reason };
}

function applyAvailability(target: ButtonWithReason, availability: M9Availability): void {
  target.button.disabled = !availability.enabled;
  target.reason.textContent = availability.enabled ? '' : availability.reason;
}

function downloadBytes(fileName: string, bytes: Uint8Array): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') return;
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function predicateOptions(): readonly M9EditorOptionSpec[] {
  return M9_EDITOR_PREDICATE_KINDS.map((kind) => ({
    value: kind,
    label: localizeM9Text(`m9.editor.predicateLabel.${kind}` as M9UiTextKey),
  }));
}

function effectOptionList(): readonly M9EditorOptionSpec[] {
  return M9_EDITOR_EFFECT_KINDS.map((kind) => ({
    value: kind,
    label: localizeM9Text(`m9.editor.effectLabel.${kind}` as M9UiTextKey),
  }));
}

function capabilityOptionList(): readonly M9EditorOptionSpec[] {
  return M9_EDITOR_CAPABILITIES.map((capability) => ({
    value: capability,
    label: localizeM9Text(`m9.editor.capabilityLabel.${capability}` as M9UiTextKey),
  }));
}

function opOptions(): readonly M9EditorOptionSpec[] {
  return M9_RULE_COMPARISON_OPS.map((op) => ({
    value: op,
    label: localizeM9Text(`m9.editor.op.${op}` as M9UiTextKey),
  }));
}

function modeOptions(): readonly M9EditorOptionSpec[] {
  return (['content', 'scenario', 'total-conversion'] as const).map((mode) => ({
    value: mode,
    label: localizeM9Text(`m9.editor.mode.${mode}` as M9UiTextKey),
  }));
}

function appliesToOptions(): readonly M9EditorOptionSpec[] {
  return (['living_characters', 'controlled_character'] as const).map((value) => ({
    value,
    label: localizeM9Text(`m9.editor.appliesTo.${value}` as M9UiTextKey),
  }));
}

function baseRulesOptionList(): readonly M9EditorOptionSpec[] {
  return (['include', 'exclude'] as const).map((value) => ({
    value,
    label: localizeM9Text(`m9.editor.baseRules.${value}` as M9UiTextKey),
  }));
}

function triggerOptionList(): readonly M9EditorOptionSpec[] {
  return [
    { value: 'monthly', label: localizeM9Text('m9.editor.trigger.monthly') },
    ...M9_RULE_TRIGGER_EVENT_TYPES.map((type) => ({
      value: `event:${type}`,
      label: localizeM9Text(`m9.editor.trigger.event.${type}` as M9UiTextKey),
    })),
  ];
}

function parseNumberInput(input: HTMLInputElement): number {
  const raw = input.value.trim();
  if (raw === '') return 0;
  return Number(raw);
}

function sandboxReportLines(report: M9EditorSandboxReport): readonly string[] {
  const lines: string[] = [];
  for (const row of report.months) {
    lines.push(localizeM9Text('m9.editor.sandboxMonth', {
      month: row.monthIndex,
      fired: row.ruleFired,
      added: row.traitsAdded,
      removed: row.traitsRemoved,
      meters: row.meterChanges,
    }));
  }
  for (const change of report.traitChanges) {
    lines.push(localizeM9Text(
      change.change === 'added' ? 'm9.editor.sandboxTraitAdded' : 'm9.editor.sandboxTraitRemoved',
      { character: change.characterLabel, trait: change.traitLabel },
    ));
  }
  for (const change of report.meterChanges) {
    lines.push(localizeM9Text('m9.editor.sandboxMeterChanged', {
      character: change.characterLabel,
      meter: change.meterLabel,
      before: change.before,
      after: change.after,
    }));
  }
  if (report.traitChanges.length === 0 && report.meterChanges.length === 0) {
    lines.push(localizeM9Text('m9.editor.sandboxNoChanges', { months: report.months.length }));
  }
  lines.push(localizeM9Text('m9.editor.sandboxTotal', { total: report.ruleFiredTotal }));
  lines.push(localizeM9Text('m9.editor.sandboxFinal', {
    month: report.finalMonthIndex,
    revision: report.finalRevision,
    hash: report.finalHash,
  }));
  return lines;
}

export function mountM9Extensions(
  root: HTMLElement,
  client: M9ClientPort,
  options: M9ViewOptions,
): () => void {
  const download = options.downloadFile ?? downloadBytes;
  const state = {
    extensions: null as M9ExtensionsData | null,
    busy: false,
    busyReason: '',
    status: { tone: 'idle' as Tone, text: localizeM9Text('m9.status.loading') },
    world: null as WorldContext | null,
    stored: [] as readonly M9WorldListItem[],
    storedLoaded: false,
    validationLines: [] as readonly string[],
    previewLines: [] as readonly string[],
    validateLines: [] as readonly string[],
    sandboxLines: [] as readonly string[],
    exportLines: [] as readonly string[],
    advanceProgress: '',
    worldExportText: '',
    activeAdvanceId: null as string | null,
  };
  let disposed = false;
  let commandSequence = 0;
  let reasonSequence = 0;

  function flags(): M9ActionFlags {
    return { busy: state.busy };
  }

  function resolver(): M9LabelResolver {
    return state.extensions?.resolver ?? M9_FALLBACK_LABEL_RESOLVER;
  }

  function nextReasonId(base: string): string {
    reasonSequence += 1;
    return `${base}-${reasonSequence}`;
  }

  /* ----------------------------------------------------------------------- */
  /* Skeleton                                                                */
  /* ----------------------------------------------------------------------- */

  const view = el('div');
  view.className = 'm9-view m6-view';
  view.dataset.testid = 'm9-view';

  const title = makeText('h1', localizeM9Text('m9.title'));
  const subtitle = makeText('p', localizeM9Text('m9.subtitle'), undefined, 'subtitle');
  const backButton = makeButton(localizeM9Text('m9.back'), 'm9-back');
  const statusEl = el('p');
  statusEl.className = 'status m6-status';
  statusEl.dataset.testid = 'm9-status';
  statusEl.dataset.tone = 'idle';
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  statusEl.textContent = state.status.text;
  view.append(title, subtitle, backButton, statusEl);

  const layout = el('div');
  layout.className = 'm9-layout m6-layout';
  layout.dataset.testid = 'm9-layout';
  const leftColumn = el('div');
  leftColumn.className = 'm9-column m6-column';
  const rightColumn = el('div');
  rightColumn.className = 'm9-column m6-column';
  layout.append(leftColumn, rightColumn);
  view.append(layout);

  function makePanel(
    testId: string,
    headingKey: M9UiTextKey,
    descriptionKey: M9UiTextKey,
  ): { section: HTMLElement; body: HTMLElement } {
    const section = el('section');
    section.className = 'm9-panel m6-panel';
    section.dataset.testid = testId;
    const headingId = `${testId}-heading`;
    section.setAttribute('aria-labelledby', headingId);
    const heading = el('h2');
    heading.setAttribute('id', headingId);
    heading.textContent = localizeM9Text(headingKey);
    const desc = makeText('p', localizeM9Text(descriptionKey), undefined, 'subtitle');
    section.append(heading, desc);
    const body = el('div');
    body.className = 'm9-panel-body m6-list';
    section.append(body);
    return { section, body };
  }

  /* ----------------------------------------------------------------------- */
  /* Mods panel                                                              */
  /* ----------------------------------------------------------------------- */

  const modsPanel = makePanel('m9-mods', 'm9.mods.section', 'm9.mods.description');
  const modImportFile = el('input');
  modImportFile.type = 'file';
  modImportFile.accept = '.json,.shinobi-mod.json,application/json';
  modImportFile.className = 'm6-visually-hidden';
  modImportFile.dataset.testid = 'm9-mod-import-file';
  modImportFile.setAttribute('aria-label', localizeM9Text('m9.mods.importFileLabel'));
  const modValidateFile = el('input');
  modValidateFile.type = 'file';
  modValidateFile.accept = '.json,.shinobi-mod.json,application/json';
  modValidateFile.className = 'm6-visually-hidden';
  modValidateFile.dataset.testid = 'm9-mod-validate-file';
  modValidateFile.setAttribute('aria-label', localizeM9Text('m9.mods.validateFileLabel'));
  const modImportAction = makeActionButton(localizeM9Text('m9.mods.import'), 'm9-mod-import', 'm9-mod-import-reason');
  const modValidateAction = makeActionButton(localizeM9Text('m9.mods.validate'), 'm9-mod-validate', 'm9-mod-validate-reason');
  const modValidationResult = el('div');
  modValidationResult.dataset.testid = 'm9-mod-validate-result';
  const modsList = el('div');
  modsList.className = 'm9-list m6-list';
  modsList.dataset.testid = 'm9-mods-list';
  modsPanel.body.append(
    modImportFile,
    modValidateFile,
    modImportAction.button,
    modImportAction.reason,
    modValidateAction.button,
    modValidateAction.reason,
    modValidationResult,
    modsList,
  );
  leftColumn.append(modsPanel.section);

  /* ----------------------------------------------------------------------- */
  /* Scenarios panel                                                         */
  /* ----------------------------------------------------------------------- */

  const scenariosPanel = makePanel('m9-scenarios', 'm9.scenarios.section', 'm9.scenarios.description');
  const scenarioSeedInput = makeInput('m9-scenario-seed', 'm9-campaign-1');
  const scenariosList = el('div');
  scenariosList.className = 'm9-list m6-list';
  scenariosList.dataset.testid = 'm9-scenarios-list';
  scenariosPanel.body.append(
    field(localizeM9Text('m9.scenarios.seedLabel'), scenarioSeedInput),
    scenariosList,
  );
  leftColumn.append(scenariosPanel.section);

  /* ----------------------------------------------------------------------- */
  /* World panel                                                             */
  /* ----------------------------------------------------------------------- */

  const worldPanel = makePanel('m9-world', 'm9.world.section', 'm9.world.description');
  const worldSummary = el('div');
  worldSummary.dataset.testid = 'm9-world-summary';
  const monthsSelect = makeSelect('m9-world-months', m9AdvanceMonthOptions(), '1');
  const advanceAction = makeActionButton(localizeM9Text('m9.world.advance'), 'm9-world-advance', 'm9-world-advance-reason');
  const cancelAction = makeActionButton(localizeM9Text('m9.world.cancel'), 'm9-world-cancel', 'm9-world-cancel-reason');
  const worldProgress = makeText('p', '', 'm9-world-progress');
  worldProgress.setAttribute('aria-live', 'polite');
  const saveAction = makeActionButton(localizeM9Text('m9.world.save'), 'm9-world-save', 'm9-world-save-reason');
  const worldExportAction = makeActionButton(localizeM9Text('m9.world.export'), 'm9-world-export', 'm9-world-export-reason');
  const worldImportAction = makeActionButton(localizeM9Text('m9.world.import'), 'm9-world-import', 'm9-world-import-reason');
  const worldImportFile = el('input');
  worldImportFile.type = 'file';
  worldImportFile.accept = '.gz,.shinobi,.json,application/gzip,application/json';
  worldImportFile.className = 'm6-visually-hidden';
  worldImportFile.dataset.testid = 'm9-world-import-file';
  worldImportFile.setAttribute('aria-label', localizeM9Text('m9.world.importFileLabel'));
  const worldExportResult = el('div');
  worldExportResult.dataset.testid = 'm9-world-export-result';
  const storedHeading = makeText('h3', localizeM9Text('m9.world.storedHeading'));
  const storedRefreshAction = makeActionButton(localizeM9Text('m9.world.storedRefresh'), 'm9-world-stored-refresh', 'm9-world-stored-refresh-reason');
  const storedList = el('div');
  storedList.className = 'm9-list m6-list';
  storedList.dataset.testid = 'm9-world-stored';
  worldPanel.body.append(
    worldSummary,
    field(localizeM9Text('m9.world.monthsLabel'), monthsSelect),
    advanceAction.button,
    advanceAction.reason,
    cancelAction.button,
    cancelAction.reason,
    worldProgress,
    saveAction.button,
    saveAction.reason,
    worldExportAction.button,
    worldExportAction.reason,
    worldExportResult,
    worldImportFile,
    worldImportAction.button,
    worldImportAction.reason,
    storedHeading,
    storedRefreshAction.button,
    storedRefreshAction.reason,
    storedList,
  );
  rightColumn.append(worldPanel.section);

  /* ----------------------------------------------------------------------- */
  /* Rules overview + history + character inspector                          */
  /* ----------------------------------------------------------------------- */

  const rulesPanel = makePanel('m9-rules', 'm9.rules.section', 'm9.rules.description');
  const rulesOverviewEl = el('div');
  rulesOverviewEl.dataset.testid = 'm9-rules-overview';
  rulesPanel.body.append(rulesOverviewEl);
  rightColumn.append(rulesPanel.section);

  const historyPanel = makePanel('m9-rules-history', 'm9.rules.history.section', 'm9.rules.history.description');
  const historyList = el('div');
  historyList.className = 'm9-list m6-list';
  historyList.dataset.testid = 'm9-rule-history';
  historyPanel.body.append(historyList);
  rightColumn.append(historyPanel.section);

  const characterPanel = makePanel('m9-character-rules', 'm9.rules.character.section', 'm9.rules.character.description');
  const characterSelect = makeSelect('m9-character-select', [], '');
  const characterTraits = el('div');
  characterTraits.dataset.testid = 'm9-character-traits';
  const characterMeters = el('div');
  characterMeters.dataset.testid = 'm9-character-meters';
  const characterMessage = makeText('p', '', 'm9-character-message');
  const characterTraitsHeading = makeText('h3', localizeM9Text('m9.rules.character.traitsHeading'));
  const characterMetersHeading = makeText('h3', localizeM9Text('m9.rules.character.metersHeading'));
  characterPanel.body.append(
    field(localizeM9Text('m9.rules.character.selectLabel'), characterSelect),
    characterMessage,
    characterTraitsHeading,
    characterTraits,
    characterMetersHeading,
    characterMeters,
  );
  rightColumn.append(characterPanel.section);

  /* ----------------------------------------------------------------------- */
  /* Editor panel                                                            */
  /* ----------------------------------------------------------------------- */

  function initialEditorDraft(): M9EditorDraft {
    const modId = 'm9-editor-draft';
    return {
      modId,
      version: '0.1.0',
      mode: 'total-conversion',
      name: localizeM9Text('m9.editor.default.name'),
      description: localizeM9Text('m9.editor.default.description'),
      scenario: {
        defName: 'scenario-editor',
        label: localizeM9Text('m9.editor.default.scenarioLabel'),
        description: localizeM9Text('m9.editor.default.scenarioDescription'),
        baseRules: 'exclude',
      },
      traits: [{ defName: 'trait-mark', label: localizeM9Text('m9.editor.default.traitLabel') }],
      meters: [{ defName: 'meter-energy', label: localizeM9Text('m9.editor.default.meterLabel'), min: 0, max: 10, initial: 5 }],
      rules: [{
        defName: 'rule-breakthrough',
        label: localizeM9Text('m9.editor.default.ruleLabel'),
        description: localizeM9Text('m9.editor.default.ruleDescription'),
        trigger: { kind: 'monthly' },
        appliesTo: 'living_characters',
        capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
        conditions: [
          { kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' },
          { kind: 'character.hasAwakened', negate: true },
          { kind: 'character.meter', meterId: m9EditorQualify(modId, 'meter-energy'), op: 'gte', value: 2 },
        ],
        needMeterDefName: 'meter-energy',
        choices: [
          {
            choiceId: 'awaken',
            label: localizeM9Text('m9.editor.default.choiceAwaken'),
            needBP: 7_000,
            costBP: 3_000,
            cost: [{ meterDefName: 'meter-energy', amount: 2 }],
            effects: [
              { kind: 'trait.add', traitId: m9EditorQualify(modId, 'trait-mark') },
              { kind: 'meter.add', meterId: m9EditorQualify(modId, 'meter-energy'), delta: -1 },
            ],
          },
          {
            choiceId: 'defer',
            label: localizeM9Text('m9.editor.default.choiceDefer'),
            needBP: 4_000,
            costBP: 6_000,
            effects: [],
          },
        ],
        maxFiresPerWorld: 6,
      }],
      texts: [],
    };
  }

  const editorPanel = makePanel('m9-editor', 'm9.editor.section', 'm9.editor.description');
  const editorDraft = initialEditorDraft();
  const editorModIdInput = makeInput('m9-editor-mod-id', editorDraft.modId);
  const editorVersionInput = makeInput('m9-editor-version', editorDraft.version);
  const editorModeSelect = makeSelect('m9-editor-mode', modeOptions(), editorDraft.mode);
  const editorNameInput = makeInput('m9-editor-name', editorDraft.name);
  const editorDescriptionInput = makeInput('m9-editor-description', editorDraft.description);

  const scenarioDefInput = makeInput('m9-editor-scenario-def', editorDraft.scenario.defName);
  const scenarioLabelInput = makeInput('m9-editor-scenario-label', editorDraft.scenario.label);
  const scenarioDescriptionInput = makeInput('m9-editor-scenario-description', editorDraft.scenario.description);
  const scenarioBaseRulesSelect = makeSelect('m9-editor-scenario-base-rules', baseRulesOptionList(), editorDraft.scenario.baseRules);

  const traitsContainer = el('div');
  traitsContainer.dataset.testid = 'm9-editor-traits';
  const traitRows: TraitRowController[] = [];
  const meterRows: MeterRowController[] = [];
  const textRows: TextRowController[] = [];
  const conditionRows: ConditionRowController[] = [];
  const choiceRows: ChoiceRowController[] = [];

  const metersContainer = el('div');
  metersContainer.dataset.testid = 'm9-editor-meters';
  const textsContainer = el('div');
  textsContainer.dataset.testid = 'm9-editor-texts';
  const conditionsContainer = el('div');
  conditionsContainer.dataset.testid = 'm9-editor-conditions';
  const choicesContainer = el('div');
  choicesContainer.dataset.testid = 'm9-editor-choices';

  const ruleDefInput = makeInput('m9-editor-rule-def', editorDraft.rules[0]!.defName);
  const ruleLabelInput = makeInput('m9-editor-rule-label', editorDraft.rules[0]!.label);
  const ruleDescriptionInput = makeInput('m9-editor-rule-description', editorDraft.rules[0]!.description ?? '');
  const ruleTriggerSelect = makeSelect('m9-editor-rule-trigger', triggerOptionList(), 'monthly');
  const ruleAppliesSelect = makeSelect('m9-editor-rule-applies-to', appliesToOptions(), editorDraft.rules[0]!.appliesTo);
  const ruleMaxFiresInput = makeInput('m9-editor-rule-max-fires', String(editorDraft.rules[0]!.maxFiresPerWorld), 'number');
  const ruleNeedMeterSelect = el('select');
  ruleNeedMeterSelect.dataset.testid = 'm9-editor-rule-need-meter';

  const capabilityBoxes = capabilityOptionList().map((option) => ({
    capability: option.value as M9Capability,
    box: makeCheckbox(`m9-editor-capability-${option.value.replace(/[^a-z0-9]+/gi, '-')}`, editorDraft.rules[0]!.capabilities.includes(option.value as M9Capability)),
    label: option.label,
  }));

  function currentModId(): string {
    return editorModIdInput.value.trim();
  }

  function traitRefOptions(): readonly M9EditorOptionSpec[] {
    return traitRows.map((row) => {
      const defName = row.defName.value.trim();
      const label = row.label.value.trim();
      return {
        value: m9EditorQualify(currentModId(), defName),
        label: label.length > 0 ? label : localizeM9Text('m9.editor.previewUnknown'),
      };
    });
  }

  function meterDefOptions(): readonly M9EditorOptionSpec[] {
    return meterRows.map((row) => {
      const defName = row.defName.value.trim();
      const label = row.label.value.trim();
      return {
        value: defName,
        label: label.length > 0 ? label : localizeM9Text('m9.editor.previewUnknown'),
      };
    });
  }

  function meterRefOptions(): readonly M9EditorOptionSpec[] {
    return meterDefOptions().map((option) => ({
      value: m9EditorQualify(currentModId(), option.value),
      label: option.label,
    }));
  }

  function refOptionsForPredicateKind(kind: M9RulePredicateKind): readonly M9EditorOptionSpec[] {
    const refKind = m9EditorPredicateReferenceKind(kind);
    if (refKind === 'none') return [{ value: '', label: localizeM9Text('m9.editor.refNone') }];
    if (refKind === 'trait') return traitRefOptions();
    if (refKind === 'meter') return meterRefOptions();
    const base = m9EditorReferenceOptions()[refKind as M9EditorReferenceKind];
    if (m9EditorPredicateReferenceOptional(kind)) {
      return [{ value: '', label: localizeM9Text('m9.editor.refAny') }, ...base];
    }
    return base;
  }

  function refOptionsForEffectKind(kind: M9RuleEffectKind): readonly M9EditorOptionSpec[] {
    return m9EditorEffectReferenceKind(kind) === 'meter' ? meterRefOptions() : traitRefOptions();
  }

  function costMeterOptions(): readonly M9EditorOptionSpec[] {
    return [
      { value: '', label: localizeM9Text('m9.editor.rule.costMeterNone') },
      ...meterDefOptions(),
    ];
  }

  function needMeterOptions(): readonly M9EditorOptionSpec[] {
    return [
      { value: '', label: localizeM9Text('m9.editor.rule.needMeterNone') },
      ...meterDefOptions(),
    ];
  }

  function makeTraitRow(initial: M9EditorTraitDraft): TraitRowController {
    const root = el('div');
    root.className = 'm9-editor-row m6-block';
    const defName = makeInput('m9-editor-trait-def', initial.defName);
    const label = makeInput('m9-editor-trait-label', initial.label);
    const remove = makeActionButton(
      localizeM9Text('m9.editor.traits.remove'),
      'm9-editor-trait-remove',
      nextReasonId('m9-editor-trait-remove-reason'),
    );
    const controller: TraitRowController = { root, defName, label, remove };
    remove.button.addEventListener('click', () => {
      const index = traitRows.indexOf(controller);
      if (index >= 0) traitRows.splice(index, 1);
      traitsContainer.replaceChildren(...traitRows.map((row) => row.root));
      refreshReferenceSelects();
      updateControls();
    });
    root.append(
      field(localizeM9Text('m9.editor.traits.defNameLabel'), defName),
      field(localizeM9Text('m9.editor.traits.labelLabel'), label),
      remove.button,
      remove.reason,
    );
    return controller;
  }

  function makeMeterRow(initial: M9EditorMeterDraft): MeterRowController {
    const root = el('div');
    root.className = 'm9-editor-row m6-block';
    const defName = makeInput('m9-editor-meter-def', initial.defName);
    const label = makeInput('m9-editor-meter-label', initial.label);
    const min = makeInput('m9-editor-meter-min', String(initial.min), 'number');
    const max = makeInput('m9-editor-meter-max', String(initial.max), 'number');
    const initialInput = makeInput('m9-editor-meter-initial', String(initial.initial), 'number');
    const remove = makeActionButton(
      localizeM9Text('m9.editor.meters.remove'),
      'm9-editor-meter-remove',
      nextReasonId('m9-editor-meter-remove-reason'),
    );
    const controller: MeterRowController = { root, defName, label, min, max, initial: initialInput, remove };
    remove.button.addEventListener('click', () => {
      const index = meterRows.indexOf(controller);
      if (index >= 0) meterRows.splice(index, 1);
      metersContainer.replaceChildren(...meterRows.map((row) => row.root));
      refreshReferenceSelects();
      updateControls();
    });
    root.append(
      field(localizeM9Text('m9.editor.meters.defNameLabel'), defName),
      field(localizeM9Text('m9.editor.meters.labelLabel'), label),
      field(localizeM9Text('m9.editor.meters.minLabel'), min),
      field(localizeM9Text('m9.editor.meters.maxLabel'), max),
      field(localizeM9Text('m9.editor.meters.initialLabel'), initialInput),
      remove.button,
      remove.reason,
    );
    return controller;
  }

  function makeTextRow(initialKey: string, initialValue: string): TextRowController {
    const root = el('div');
    root.className = 'm9-editor-row m6-block';
    const key = makeInput('m9-editor-text-key', initialKey);
    const value = makeInput('m9-editor-text-value', initialValue);
    const remove = makeActionButton(
      localizeM9Text('m9.editor.texts.remove'),
      'm9-editor-text-remove',
      nextReasonId('m9-editor-text-remove-reason'),
    );
    const controller: TextRowController = { root, key, value, remove };
    remove.button.addEventListener('click', () => {
      const index = textRows.indexOf(controller);
      if (index >= 0) textRows.splice(index, 1);
      textsContainer.replaceChildren(...textRows.map((row) => row.root));
      updateControls();
    });
    root.append(
      field(localizeM9Text('m9.editor.texts.keyLabel'), key),
      field(localizeM9Text('m9.editor.texts.valueLabel'), value),
      remove.button,
      remove.reason,
    );
    return controller;
  }

  function makeConditionRow(
    predicate: M9Predicate,
    onRemove: (row: ConditionRowController) => void,
  ): ConditionRowController {
    const root = el('div');
    root.className = 'm9-editor-row m6-block';
    const kind = makeSelect('m9-editor-condition-kind', predicateOptions(), predicate.kind);
    const opSelect = makeSelect('m9-editor-condition-op', opOptions(), 'gte');
    if ('op' in predicate) opSelect.value = predicate.op;
    const valueInput = makeInput(
      'm9-editor-condition-value',
      'value' in predicate ? String(predicate.value) : '0',
      'number',
    );
    const raw = predicate as unknown as Record<string, unknown>;
    const initialRef = String(
      raw.traitId ?? raw.meterId ?? raw.bloodlineId ?? raw.knowledgeId
      ?? raw.officeId ?? raw.provinceId ?? raw.artifactId ?? raw.skillId ?? '',
    );
    const refSelect = makeSelect(
      'm9-editor-condition-ref',
      refOptionsForPredicateKind(predicate.kind),
      initialRef,
    );
    const negateInput = makeCheckbox('m9-editor-condition-negate', predicate.negate === true);
    const remove = makeActionButton(
      localizeM9Text('m9.editor.rule.conditionRemove'),
      'm9-editor-condition-remove',
      nextReasonId('m9-editor-condition-remove-reason'),
    );
    const controller: ConditionRowController = {
      root,
      kind,
      op: opSelect,
      value: valueInput,
      ref: refSelect,
      negate: negateInput,
      remove,
    };
    kind.addEventListener('change', () => {
      writeSelectOptions(refSelect, refOptionsForPredicateKind(kind.value as M9RulePredicateKind), '');
    });
    remove.button.addEventListener('click', () => onRemove(controller));
    root.append(
      field(localizeM9Text('m9.editor.rule.predicateKindLabel'), kind),
      field(localizeM9Text('m9.editor.rule.opLabel'), opSelect),
      field(localizeM9Text('m9.editor.rule.valueLabel'), valueInput),
      field(localizeM9Text('m9.editor.rule.refLabel'), refSelect),
      field(localizeM9Text('m9.editor.rule.negateLabel'), negateInput),
      remove.button,
      remove.reason,
    );
    return controller;
  }

  function readPredicateRow(row: ConditionRowController): M9Predicate {
    const kind = row.kind.value as M9RulePredicateKind;
    const input: M9EditorPredicateInput = {
      reference: row.ref.value,
      op: row.op.value as M9RuleComparisonOp,
      value: parseNumberInput(row.value),
      negate: row.negate.checked,
    };
    return m9EditorBuildPredicate(kind, input);
  }

  function makeEffectRow(
    effect: M9Effect,
    onRemove: (row: EffectRowController) => void,
  ): EffectRowController {
    const root = el('div');
    root.className = 'm9-editor-row m6-block';
    const kind = makeSelect('m9-editor-effect-kind', effectOptionList(), effect.kind);
    const raw = effect as unknown as Record<string, unknown>;
    const initialRef = String(raw.traitId ?? raw.meterId ?? '');
    const refSelect = makeSelect('m9-editor-effect-ref', refOptionsForEffectKind(effect.kind), initialRef);
    const deltaInput = makeInput('m9-editor-effect-delta', 'delta' in effect ? String(effect.delta) : '0', 'number');
    const remove = makeActionButton(
      localizeM9Text('m9.editor.rule.effectRemove'),
      'm9-editor-effect-remove',
      nextReasonId('m9-editor-effect-remove-reason'),
    );
    const controller: EffectRowController = { root, kind, ref: refSelect, delta: deltaInput, remove };
    kind.addEventListener('change', () => {
      writeSelectOptions(refSelect, refOptionsForEffectKind(kind.value as M9RuleEffectKind), '');
    });
    remove.button.addEventListener('click', () => onRemove(controller));
    root.append(
      field(localizeM9Text('m9.editor.rule.effectKindLabel'), kind),
      field(localizeM9Text('m9.editor.rule.effectRefLabel'), refSelect),
      field(localizeM9Text('m9.editor.rule.effectDeltaLabel'), deltaInput),
      remove.button,
      remove.reason,
    );
    return controller;
  }

  function readEffectRow(row: EffectRowController): M9Effect {
    const kind = row.kind.value as M9RuleEffectKind;
    const input: M9EditorEffectInput = { reference: row.ref.value, delta: parseNumberInput(row.delta) };
    return m9EditorBuildEffect(kind, input);
  }

  function makeChoiceRow(
    choice: M9EditorChoiceDraft,
    onRemove: (row: ChoiceRowController) => void,
  ): ChoiceRowController {
    const root = el('div');
    root.className = 'm9-editor-row m6-block';
    const choiceId = makeInput('m9-editor-choice-id', choice.choiceId);
    const label = makeInput('m9-editor-choice-label', choice.label);
    const needBP = makeInput('m9-editor-choice-need', String(choice.needBP), 'number');
    const costBP = makeInput('m9-editor-choice-cost', String(choice.costBP), 'number');
    const costMeter = makeSelect(
      'm9-editor-choice-cost-meter',
      costMeterOptions(),
      choice.cost?.[0]?.meterDefName ?? '',
    );
    const costAmount = makeInput('m9-editor-choice-cost-amount', String(choice.cost?.[0]?.amount ?? 1), 'number');
    const effectsContainer = el('div');
    effectsContainer.dataset.testid = 'm9-editor-effects';
    const effectRows: EffectRowController[] = [];
    const addEffect = makeActionButton(
      localizeM9Text('m9.editor.rule.effectAdd'),
      'm9-editor-effect-add',
      nextReasonId('m9-editor-effect-add-reason'),
    );
    const addEffectRow = (effect: M9Effect): EffectRowController => {
      const row = makeEffectRow(effect, (removed) => {
        const index = effectRows.indexOf(removed);
        if (index >= 0) effectRows.splice(index, 1);
        effectsContainer.replaceChildren(...effectRows.map((entry) => entry.root));
        updateControls();
      });
      effectRows.push(row);
      return row;
    };
    for (const effect of choice.effects) addEffectRow(effect);
    addEffect.button.addEventListener('click', () => {
      const nextEffect: M9Effect = { kind: 'trait.add', traitId: traitRefOptions()[0]?.value ?? '' };
      effectsContainer.append(addEffectRow(nextEffect).root);
      updateControls();
    });
    effectsContainer.replaceChildren(...effectRows.map((entry) => entry.root));
    const remove = makeActionButton(
      localizeM9Text('m9.editor.rule.choiceRemove'),
      'm9-editor-choice-remove',
      nextReasonId('m9-editor-choice-remove-reason'),
    );
    const controller: ChoiceRowController = {
      root,
      choiceId,
      label,
      needBP,
      costBP,
      costMeter,
      costAmount,
      effectsContainer,
      effectRows,
      remove,
    };
    remove.button.addEventListener('click', () => onRemove(controller));
    root.append(
      field(localizeM9Text('m9.editor.rule.choiceIdLabel'), choiceId),
      field(localizeM9Text('m9.editor.rule.choiceLabelLabel'), label),
      field(localizeM9Text('m9.editor.rule.needWeightLabel'), needBP),
      field(localizeM9Text('m9.editor.rule.costWeightLabel'), costBP),
      field(localizeM9Text('m9.editor.rule.costMeterLabel'), costMeter),
      field(localizeM9Text('m9.editor.rule.costAmountLabel'), costAmount),
      makeText('p', localizeM9Text('m9.editor.rule.effectsLabel')),
      effectsContainer,
      addEffect.button,
      addEffect.reason,
      remove.button,
      remove.reason,
    );
    return controller;
  }

  function readChoiceRow(row: ChoiceRowController): M9EditorChoiceDraft {
    const meterDefName = row.costMeter.value;
    const effects = row.effectRows.map(readEffectRow);
    const cost = meterDefName === ''
      ? undefined
      : [{ meterDefName, amount: parseNumberInput(row.costAmount) }];
    return {
      choiceId: row.choiceId.value.trim(),
      label: row.label.value.trim(),
      needBP: parseNumberInput(row.needBP),
      costBP: parseNumberInput(row.costBP),
      ...(cost === undefined ? {} : { cost }),
      effects,
    };
  }

  function addTraitRow(trait: M9EditorTraitDraft): TraitRowController {
    const row = makeTraitRow(trait);
    traitRows.push(row);
    traitsContainer.append(row.root);
    return row;
  }

  function addMeterRow(meter: M9EditorMeterDraft): MeterRowController {
    const row = makeMeterRow(meter);
    meterRows.push(row);
    metersContainer.append(row.root);
    return row;
  }

  function addTextRow(key: string, value: string): TextRowController {
    const row = makeTextRow(key, value);
    textRows.push(row);
    textsContainer.append(row.root);
    return row;
  }

  function addConditionRow(predicate: M9Predicate): ConditionRowController {
    const row = makeConditionRow(predicate, (removed) => {
      const index = conditionRows.indexOf(removed);
      if (index >= 0) conditionRows.splice(index, 1);
      conditionsContainer.replaceChildren(...conditionRows.map((entry) => entry.root));
      updateControls();
    });
    conditionRows.push(row);
    conditionsContainer.append(row.root);
    return row;
  }

  function addChoiceRow(choice: M9EditorChoiceDraft): ChoiceRowController {
    const row = makeChoiceRow(choice, (removed) => {
      const index = choiceRows.indexOf(removed);
      if (index >= 0) choiceRows.splice(index, 1);
      choicesContainer.replaceChildren(...choiceRows.map((entry) => entry.root));
      updateControls();
    });
    choiceRows.push(row);
    choicesContainer.append(row.root);
    return row;
  }

  function refreshReferenceSelects(): void {
    writeSelectOptions(ruleNeedMeterSelect, needMeterOptions(), ruleNeedMeterSelect.value);
    for (const row of conditionRows) {
      const refKind = m9EditorPredicateReferenceKind(row.kind.value as M9RulePredicateKind);
      if (refKind === 'trait' || refKind === 'meter') {
        writeSelectOptions(row.ref, refOptionsForPredicateKind(row.kind.value as M9RulePredicateKind), row.ref.value);
      }
    }
    for (const row of choiceRows) {
      writeSelectOptions(row.costMeter, costMeterOptions(), row.costMeter.value);
      for (const effect of row.effectRows) {
        const refKind = m9EditorEffectReferenceKind(effect.kind.value as M9RuleEffectKind);
        writeSelectOptions(effect.ref, refOptionsForEffectKind(effect.kind.value as M9RuleEffectKind), effect.ref.value);
        void refKind;
      }
    }
  }

  // Build the initial rows: traits and meters first (reference catalogs), then conditions/choices.
  for (const trait of editorDraft.traits) addTraitRow(trait);
  for (const meter of editorDraft.meters) addMeterRow(meter);
  writeSelectOptions(ruleNeedMeterSelect, needMeterOptions(), editorDraft.rules[0]!.needMeterDefName ?? '');
  for (const predicate of editorDraft.rules[0]!.conditions) addConditionRow(predicate);
  for (const choice of editorDraft.rules[0]!.choices) addChoiceRow(choice);

  const traitAddAction = makeActionButton(localizeM9Text('m9.editor.traits.add'), 'm9-editor-trait-add', 'm9-editor-trait-add-reason');
  traitAddAction.button.addEventListener('click', () => {
    addTraitRow({ defName: 'trait-new', label: localizeM9Text('m9.editor.previewUnknown') });
    refreshReferenceSelects();
    updateControls();
  });
  const meterAddAction = makeActionButton(localizeM9Text('m9.editor.meters.add'), 'm9-editor-meter-add', 'm9-editor-meter-add-reason');
  meterAddAction.button.addEventListener('click', () => {
    addMeterRow({ defName: 'meter-new', label: localizeM9Text('m9.editor.previewUnknown'), min: 0, max: 10, initial: 0 });
    refreshReferenceSelects();
    updateControls();
  });
  const conditionAddAction = makeActionButton(localizeM9Text('m9.editor.rule.conditionAdd'), 'm9-editor-condition-add', 'm9-editor-condition-add-reason');
  conditionAddAction.button.addEventListener('click', () => {
    addConditionRow({ kind: 'character.living' });
    updateControls();
  });
  const choiceAddAction = makeActionButton(localizeM9Text('m9.editor.rule.choiceAdd'), 'm9-editor-choice-add', 'm9-editor-choice-add-reason');
  choiceAddAction.button.addEventListener('click', () => {
    addChoiceRow({
      choiceId: 'choice-new',
      label: localizeM9Text('m9.editor.previewUnknown'),
      needBP: 5_000,
      costBP: 5_000,
      effects: [],
    });
    updateControls();
  });
  const textAddAction = makeActionButton(localizeM9Text('m9.editor.texts.add'), 'm9-editor-text-add', 'm9-editor-text-add-reason');
  textAddAction.button.addEventListener('click', () => {
    addTextRow(`${currentModId()}:note.label`, localizeM9Text('m9.editor.previewUnknown'));
    updateControls();
  });

  const previewAction = makeActionButton(localizeM9Text('m9.editor.preview'), 'm9-editor-preview', 'm9-editor-preview-reason');
  const validateAction = makeActionButton(localizeM9Text('m9.editor.validate'), 'm9-editor-validate', 'm9-editor-validate-reason');
  const sandboxAction = makeActionButton(localizeM9Text('m9.editor.sandbox'), 'm9-editor-sandbox', 'm9-editor-sandbox-reason');
  const editorExportAction = makeActionButton(localizeM9Text('m9.editor.export'), 'm9-editor-export', 'm9-editor-export-reason');

  const previewResult = el('div');
  previewResult.dataset.testid = 'm9-editor-preview-result';
  const validateResult = el('div');
  validateResult.dataset.testid = 'm9-editor-validate-result';
  const sandboxResult = el('div');
  sandboxResult.dataset.testid = 'm9-editor-sandbox-result';
  const exportResult = el('div');
  exportResult.dataset.testid = 'm9-editor-export-result';

  const capabilityRow = el('div');
  capabilityRow.className = 'm9-checkbox-row';
  for (const entry of capabilityBoxes) {
    const wrapper = el('label');
    wrapper.className = 'm6-field';
    const caption = el('span');
    caption.textContent = entry.label;
    wrapper.append(caption, entry.box);
    capabilityRow.append(wrapper);
  }

  editorPanel.body.append(
    field(localizeM9Text('m9.editor.modIdLabel'), editorModIdInput),
    field(localizeM9Text('m9.editor.versionLabel'), editorVersionInput),
    field(localizeM9Text('m9.editor.modeLabel'), editorModeSelect),
    field(localizeM9Text('m9.editor.nameLabel'), editorNameInput),
    field(localizeM9Text('m9.editor.descriptionLabel'), editorDescriptionInput),
    makeText('h3', localizeM9Text('m9.editor.scenario.section')),
    field(localizeM9Text('m9.editor.scenario.defNameLabel'), scenarioDefInput),
    field(localizeM9Text('m9.editor.scenario.labelLabel'), scenarioLabelInput),
    field(localizeM9Text('m9.editor.scenario.descriptionLabel'), scenarioDescriptionInput),
    field(localizeM9Text('m9.editor.scenario.baseRulesLabel'), scenarioBaseRulesSelect),
    makeText('h3', localizeM9Text('m9.editor.traits.section')),
    traitsContainer,
    traitAddAction.button,
    traitAddAction.reason,
    makeText('h3', localizeM9Text('m9.editor.meters.section')),
    metersContainer,
    meterAddAction.button,
    meterAddAction.reason,
    makeText('h3', localizeM9Text('m9.editor.rule.section')),
    field(localizeM9Text('m9.editor.rule.defNameLabel'), ruleDefInput),
    field(localizeM9Text('m9.editor.rule.labelLabel'), ruleLabelInput),
    field(localizeM9Text('m9.editor.rule.descriptionLabel'), ruleDescriptionInput),
    field(localizeM9Text('m9.editor.rule.triggerLabel'), ruleTriggerSelect),
    field(localizeM9Text('m9.editor.rule.appliesToLabel'), ruleAppliesSelect),
    field(localizeM9Text('m9.editor.rule.maxFiresLabel'), ruleMaxFiresInput),
    field(localizeM9Text('m9.editor.rule.needMeterLabel'), ruleNeedMeterSelect),
    field(localizeM9Text('m9.editor.rule.capabilitiesLabel'), capabilityRow),
    field(localizeM9Text('m9.editor.rule.conditionsLabel'), conditionsContainer),
    conditionAddAction.button,
    conditionAddAction.reason,
    field(localizeM9Text('m9.editor.rule.choicesLabel'), choicesContainer),
    choiceAddAction.button,
    choiceAddAction.reason,
    makeText('h3', localizeM9Text('m9.editor.texts.section')),
    textsContainer,
    textAddAction.button,
    textAddAction.reason,
    previewAction.button,
    previewAction.reason,
    makeText('h3', localizeM9Text('m9.editor.previewHeading')),
    previewResult,
    validateAction.button,
    validateAction.reason,
    makeText('h3', localizeM9Text('m9.editor.validateHeading')),
    validateResult,
    sandboxAction.button,
    sandboxAction.reason,
    makeText('h3', localizeM9Text('m9.editor.sandboxHeading', { months: 12 })),
    sandboxResult,
    editorExportAction.button,
    editorExportAction.reason,
    makeText('h3', localizeM9Text('m9.editor.exportHeading')),
    exportResult,
  );
  leftColumn.append(editorPanel.section);

  /* ----------------------------------------------------------------------- */
  /* State helpers                                                           */
  /* ----------------------------------------------------------------------- */

  const modRows: ModRowController[] = [];
  const scenarioRows: ScenarioRowController[] = [];
  const storedRows: StoredRowController[] = [];
  const staticGated: Array<{ readonly target: ButtonWithReason; readonly gate: () => M9Availability }> = [];

  function registerStatic(target: ButtonWithReason, gate: () => M9Availability): void {
    staticGated.push({ target, gate });
  }

  function setStatus(text: string, tone: Tone): void {
    state.status = { tone, text };
    statusEl.textContent = text;
    statusEl.dataset.tone = tone;
    updateControls();
  }

  function updateControls(): void {
    for (const entry of staticGated) applyAvailability(entry.target, entry.gate());
    const modGate = m9BusyAvailability(flags());
    for (const row of modRows) {
      applyAvailability(row.toggle, modGate);
      applyAvailability(row.exportButton, modGate);
      applyAvailability(row.remove, modGate);
    }
    for (const row of scenarioRows) {
      applyAvailability(row.create, m9ScenarioCreateAvailability(row.scenario, scenarioSeedInput.value, flags()));
    }
    for (const row of storedRows) applyAvailability(row.open, modGate);
    for (const row of [...traitRows, ...meterRows, ...textRows, ...conditionRows, ...choiceRows]) {
      applyAvailability(row.remove, modGate);
    }
    for (const row of choiceRows) {
      for (const effect of row.effectRows) applyAvailability(effect.remove, modGate);
    }
    applyAvailability(cancelAction, {
      enabled: state.activeAdvanceId !== null,
      reason: state.activeAdvanceId !== null ? '' : localizeM9Text('m9.world.reason.cancelIdle'),
    });
  }

  /* ----------------------------------------------------------------------- */
  /* Views                                                                   */
  /* ----------------------------------------------------------------------- */

  function renderValidationResult(): void {
    modValidationResult.replaceChildren(...state.validationLines.map((line, index) =>
      makeText('p', line, `m9-mod-validate-line-${index}`)));
    updateControls();
  }

  function renderMods(): void {
    modRows.length = 0;
    modsList.replaceChildren();
    const extensions = state.extensions;
    if (extensions === null || extensions.mods.length === 0) {
      modsList.append(makeText('p', localizeM9Text('m9.mods.empty'), 'm9-mods-empty'));
      updateControls();
      return;
    }
    extensions.mods.forEach((mod, index) => {
      const row = el('div');
      row.className = 'm9-row m6-block';
      row.dataset.testid = 'm9-mod-row';
      row.dataset.modId = mod.modId;
      row.dataset.enabled = String(mod.enabled);
      const titleLine = makeText('p', localizeM9Text('m9.mods.row', {
        name: mod.displayName,
        version: mod.version,
        mode: mod.modeLabel,
        state: mod.enabledLabel,
      }), 'm9-mod-title');
      const metaLine = makeText('p', localizeM9Text('m9.mods.rowMeta', {
        fileName: mod.fileName,
        bytes: mod.packageByteLength,
        hash: mod.shortHash,
      }), 'm9-mod-meta');
      const descLine = makeText('p', mod.description, 'm9-mod-description');
      const toggle = makeActionButton(
        localizeM9Text(mod.enabled ? 'm9.mods.disable' : 'm9.mods.enable'),
        'm9-mod-toggle',
        nextReasonId(`m9-mod-toggle-reason-${index}`),
      );
      const exportButton = makeActionButton(
        localizeM9Text('m9.mods.export'),
        'm9-mod-export',
        nextReasonId(`m9-mod-export-reason-${index}`),
      );
      const remove = makeActionButton(
        localizeM9Text('m9.mods.remove'),
        'm9-mod-remove',
        nextReasonId(`m9-mod-remove-reason-${index}`),
      );
      toggle.button.addEventListener('click', () => void runToggleMod(mod));
      exportButton.button.addEventListener('click', () => void runExportMod(mod));
      remove.button.addEventListener('click', () => void runRemoveMod(mod));
      row.append(
        titleLine,
        metaLine,
        descLine,
        toggle.button,
        toggle.reason,
        exportButton.button,
        exportButton.reason,
        remove.button,
        remove.reason,
      );
      modRows.push({ mod, toggle, exportButton, remove });
      modsList.append(row);
    });
    updateControls();
  }

  function renderScenarios(): void {
    scenarioRows.length = 0;
    scenariosList.replaceChildren();
    const extensions = state.extensions;
    if (extensions === null || extensions.scenarios.length === 0) {
      scenariosList.append(makeText('p', localizeM9Text('m9.scenarios.reason.notFound'), 'm9-scenarios-empty'));
      updateControls();
      return;
    }
    extensions.scenarios.forEach((scenario, index) => {
      const row = el('div');
      row.className = 'm9-row m6-block';
      row.dataset.testid = 'm9-scenario-row';
      row.dataset.scenarioId = scenario.scenarioId;
      row.dataset.closureReady = String(scenario.modClosureReady);
      const label = makeText('p', scenario.label, 'm9-scenario-label');
      const description = makeText('p', scenario.description, 'm9-scenario-description');
      const meta = makeText('p', `${scenario.modeLabel} · ${localizeM9Text('m9.scenarios.baseRulesLabel', { value: scenario.baseRulesLabel })}`, 'm9-scenario-meta');
      const closure = makeText('p', localizeM9Text('m9.scenarios.modClosure', {
        mods: scenario.modClosureLabels.length === 0
          ? localizeM9Text('m9.scenarios.modClosureEmpty')
          : scenario.modClosureLabels.join(localizeM9Text('m9.text.listSeparator')),
      }), 'm9-scenario-closure');
      const create = makeActionButton(
        localizeM9Text('m9.scenarios.create'),
        'm9-scenario-create',
        nextReasonId(`m9-scenario-create-reason-${index}`),
      );
      create.button.addEventListener('click', () => void runScenarioCreate(scenario));
      row.append(label, description, meta, closure, create.button, create.reason);
      scenarioRows.push({ scenario, create });
      scenariosList.append(row);
    });
    updateControls();
  }

  function renderStored(): void {
    storedRows.length = 0;
    storedList.replaceChildren();
    if (!state.storedLoaded || state.stored.length === 0) {
      storedList.append(makeText('p', localizeM9Text('m9.world.storedEmpty'), 'm9-world-stored-empty'));
      updateControls();
      return;
    }
    state.stored.forEach((item, index) => {
      const row = el('div');
      row.className = 'm9-row m6-block';
      row.dataset.testid = 'm9-stored-row';
      row.dataset.worldId = item.worldId;
      row.dataset.branchId = item.branchId;
      const line = makeText('p', localizeM9Text('m9.world.storedRow', {
        month: item.monthIndex,
        revision: item.revision,
        branch: item.branchId === 'main'
          ? localizeM9Text('m9.world.branch.main')
          : localizeM9Text('m9.world.branch.other'),
      }), 'm9-stored-row-text');
      const open = makeActionButton(
        localizeM9Text('m9.world.storedOpen'),
        'm9-stored-open',
        nextReasonId(`m9-stored-open-reason-${index}`),
      );
      open.button.addEventListener('click', () => void runOpenStored(item));
      row.append(line, open.button, open.reason);
      storedRows.push({ open });
      storedList.append(row);
    });
    updateControls();
  }

  function renderWorld(): void {
    worldSummary.replaceChildren();
    worldProgress.textContent = state.advanceProgress;
    worldExportResult.replaceChildren();
    if (state.worldExportText.length > 0) {
      worldExportResult.append(makeText('p', state.worldExportText, 'm9-world-export-text'));
    }
    const world = state.world;
    if (world === null) {
      worldSummary.append(makeText('p', localizeM9Text('m9.world.noWorld'), 'm9-world-empty'));
      updateControls();
      return;
    }
    const overview = m9RulesOverviewView(world.rules.overview, resolver());
    worldSummary.append(
      makeText('p', localizeM9Text('m9.world.summary', {
        month: world.state.clock.monthIndex,
        revision: world.state.revision,
        scenario: overview.scenarioLabel,
      }), 'm9-world-summary-text'),
      makeText('p', localizeM9Text('m9.world.closure', {
        mods: world.rules.overview.modClosure.length === 0
          ? localizeM9Text('m9.scenarios.modClosureEmpty')
          : world.rules.overview.modClosure.map((modId) => resolver().resolveMod(modId))
            .join(localizeM9Text('m9.text.listSeparator')),
      }), 'm9-world-closure'),
      makeText('p', localizeM9Text('m9.world.hash', { hash: hashM9WorldState(world.state) }), 'm9-world-hash'),
    );
    updateControls();
  }

  function renderRules(): void {
    rulesOverviewEl.replaceChildren();
    const world = state.world;
    if (world === null) {
      rulesOverviewEl.append(makeText('p', localizeM9Text('m9.world.noWorld'), 'm9-rules-empty'));
      updateControls();
      return;
    }
    const view: M9RulesOverviewView = m9RulesOverviewView(world.rules.overview, resolver());
    rulesOverviewEl.append(
      makeText('p', localizeM9Text('m9.rules.overview', {
        scenario: view.scenarioLabel,
        baseRules: view.baseRulesLabel,
        ruleCount: view.ruleCount,
        traitCount: view.traitDefinitionCount,
        meterCount: view.meterDefinitionCount,
      }), 'm9-rules-scenario'),
      makeText('p', localizeM9Text('m9.rules.firesThisMonth', { count: view.firesThisMonth }), 'm9-rules-fires'),
    );
    if (view.historyGap) {
      rulesOverviewEl.append(makeText('p', localizeM9Text('m9.rules.historyGap'), 'm9-rules-history-gap'));
    }
    if (view.fireRows.length === 0) {
      rulesOverviewEl.append(makeText('p', localizeM9Text('m9.rules.fireCountsEmpty'), 'm9-rules-fire-empty'));
    } else {
      for (const row of view.fireRows) {
        rulesOverviewEl.append(makeText('p', localizeM9Text('m9.rules.fireRow', {
          rule: row.label,
          fires: row.fires,
          max: row.max,
        }), 'm9-rules-fire-row'));
      }
    }
    rulesOverviewEl.append(makeText(
      'p',
      view.activeTraitLabels.length === 0
        ? localizeM9Text('m9.rules.activeTraitsEmpty')
        : localizeM9Text('m9.rules.activeTraits', {
          traits: view.activeTraitLabels.join(localizeM9Text('m9.text.listSeparator')),
        }),
      'm9-rules-active-traits',
    ));
    updateControls();
  }

  function renderHistory(): void {
    historyList.replaceChildren();
    const world = state.world;
    const rows = world === null ? [] : m9RuleHistoryRows(world.state, resolver());
    if (rows.length === 0) {
      historyList.append(makeText('p', localizeM9Text('m9.rules.historyEmpty'), 'm9-rule-history-empty'));
      updateControls();
      return;
    }
    rows.forEach((row, index) => {
      const item = el('div');
      item.className = 'm9-history-row m6-block';
      item.dataset.testid = 'm9-rule-history-row';
      item.dataset.sequence = String(row.sequence);
      item.append(makeText('p', row.text, `m9-rule-history-text-${index}`));
      for (const outcome of row.outcomes) {
        item.append(makeText('p', outcome, undefined, 'm9-history-outcome'));
      }
      historyList.append(item);
    });
    updateControls();
  }

  function renderCharacterInspector(): void {
    const world = state.world;
    characterTraits.replaceChildren();
    characterMeters.replaceChildren();
    characterMessage.textContent = '';
    if (world === null) {
      writeSelectOptions(characterSelect, [], '');
      characterMessage.textContent = localizeM9Text('m9.world.noWorld');
      updateControls();
      return;
    }
    const characters = world.rules.characters;
    writeSelectOptions(
      characterSelect,
      characters.map((character) => ({ value: character.characterId, label: character.name })),
      world.rules.selectedCharacterId,
    );
    if (characters.length === 0) {
      characterMessage.textContent = localizeM9Text('m9.rules.character.noCharacters');
      updateControls();
      return;
    }
    const view: M9CharacterRulesView = m9CharacterRulesView(world.rules.characterRules, resolver());
    if (!view.found) {
      characterMessage.textContent = view.message;
      updateControls();
      return;
    }
    if (view.traits.length === 0) {
      characterTraits.append(makeText('p', localizeM9Text('m9.rules.character.traitsEmpty'), 'm9-character-traits-empty'));
    } else {
      for (const trait of view.traits) {
        characterTraits.append(makeText('p', trait, 'm9-character-trait-row'));
      }
    }
    for (const meter of view.meters) {
      characterMeters.append(makeText('p', meter, 'm9-character-meter-row'));
    }
    updateControls();
  }

  function renderEditorResults(): void {
    previewResult.replaceChildren(...state.previewLines.map((line, index) =>
      makeText('p', line, `m9-editor-preview-line-${index}`)));
    validateResult.replaceChildren(...state.validateLines.map((line, index) =>
      makeText('p', line, `m9-editor-validate-line-${index}`)));
    sandboxResult.replaceChildren(...state.sandboxLines.map((line, index) =>
      makeText('p', line, `m9-editor-sandbox-line-${index}`)));
    exportResult.replaceChildren(...state.exportLines.map((line, index) =>
      makeText('p', line, `m9-editor-export-line-${index}`)));
    updateControls();
  }

  /* ----------------------------------------------------------------------- */
  /* Editor draft read/write                                                 */
  /* ----------------------------------------------------------------------- */

  function readRuleForm(): M9EditorRuleDraft {
    const capabilities = capabilityBoxes
      .filter((entry) => entry.box.checked)
      .map((entry) => entry.capability);
    const description = ruleDescriptionInput.value.trim();
    const needMeter = ruleNeedMeterSelect.value;
    return {
      defName: ruleDefInput.value.trim(),
      label: ruleLabelInput.value.trim(),
      ...(description.length === 0 ? {} : { description }),
      trigger: m9EditorTriggerFromValue(ruleTriggerSelect.value),
      appliesTo: ruleAppliesSelect.value as M9EditorRuleDraft['appliesTo'],
      capabilities: capabilities as readonly M9Capability[],
      conditions: conditionRows.map(readPredicateRow),
      ...(needMeter === '' ? {} : { needMeterDefName: needMeter }),
      choices: choiceRows.map(readChoiceRow),
      maxFiresPerWorld: parseNumberInput(ruleMaxFiresInput),
    };
  }

  function readEditorDraft(): M9EditorDraft {
    const scenario: M9EditorScenarioDraft = {
      defName: scenarioDefInput.value.trim(),
      label: scenarioLabelInput.value.trim(),
      description: scenarioDescriptionInput.value.trim(),
      baseRules: scenarioBaseRulesSelect.value as 'include' | 'exclude',
    };
    return {
      modId: editorModIdInput.value.trim(),
      version: editorVersionInput.value.trim(),
      mode: editorModeSelect.value as M9EditorDraft['mode'],
      name: editorNameInput.value.trim(),
      description: editorDescriptionInput.value.trim(),
      scenario,
      traits: traitRows.map((row) => ({
        defName: row.defName.value.trim(),
        label: row.label.value.trim(),
      })),
      meters: meterRows.map((row) => ({
        defName: row.defName.value.trim(),
        label: row.label.value.trim(),
        min: parseNumberInput(row.min),
        max: parseNumberInput(row.max),
        initial: parseNumberInput(row.initial),
      })),
      rules: [readRuleForm()],
      texts: textRows.map((row) => ({ key: row.key.value.trim(), value: row.value.value })),
    };
  }

  /* ----------------------------------------------------------------------- */
  /* Operations                                                              */
  /* ----------------------------------------------------------------------- */

  async function refreshExtensions(): Promise<void> {
    try {
      const extensions = await m9FetchExtensions(client);
      if (disposed) return;
      state.extensions = extensions;
      renderMods();
      renderScenarios();
      renderWorld();
      renderRules();
      renderHistory();
      renderCharacterInspector();
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.status.loadFailed', { message: describeM9Error(error) }), 'bad');
    }
  }

  async function loadStoredList(): Promise<void> {
    try {
      const items = await client.listStored();
      if (disposed) return;
      state.stored = items;
      state.storedLoaded = true;
    } catch {
      if (!disposed) {
        state.stored = [];
        state.storedLoaded = true;
      }
    }
    if (!disposed) renderStored();
  }

  async function applyWorld(
    scope: M9Scope,
    nextState: M9WorldState,
    preferredCharacterId?: string,
  ): Promise<void> {
    const rules = await m9FetchWorldRules(client, nextState, preferredCharacterId);
    if (disposed) return;
    state.world = { scope, state: nextState, rules };
    renderWorld();
    renderRules();
    renderHistory();
    renderCharacterInspector();
    updateControls();
  }

  async function runScenarioCreate(scenario: M9ScenarioViewRow): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.scenarios.creating');
    updateControls();
    try {
      const result = await client.create(
        scenarioSeedInput.value.trim(),
        undefined,
        undefined,
        undefined,
        undefined,
        scenario.scenarioId,
      );
      if (disposed) return;
      if (isM9CreateCancelled(result)) {
        setStatus(localizeM9Text('m9.world.duplicate'), 'warn');
        return;
      }
      await applyWorld({ worldId: result.worldId, branchId: 'main' }, result);
      setStatus(localizeM9Text('m9.scenarios.created', {
        month: result.clock.monthIndex,
        revision: result.revision,
      }), 'good');
      await loadStoredList();
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.scenarios.createFailed', { reason: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  async function runOpenStored(item: M9WorldListItem): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.status.loading');
    updateControls();
    try {
      const loaded = await client.load(item.worldId, item.branchId);
      if (disposed) return;
      await applyWorld({ worldId: item.worldId, branchId: item.branchId }, loaded);
      setStatus(localizeM9Text('m9.world.opened', {
        month: loaded.clock.monthIndex,
        revision: loaded.revision,
      }), 'good');
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.world.loadFailed', { reason: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  function controlledActorId(world: WorldContext): string | null {
    const controlled = world.state.politics.controlledCharacterId;
    if (controlled === null) return null;
    const actor = world.state.characters.find((character) => String(character.characterId) === String(controlled));
    if (actor === undefined || actor.status !== 'living') return null;
    return String(controlled);
  }

  async function runAdvance(): Promise<void> {
    if (state.busy) return;
    const world = state.world;
    if (world === null) return;
    const months = Number(monthsSelect.value) || M9_ADVANCE_MONTH_OPTIONS[0];
    const actorId = controlledActorId(world);
    if (actorId === null) return;
    const availability = m9WorldAdvanceAvailability(world.state, months, flags());
    if (!availability.enabled) return;
    commandSequence += 1;
    const commandId = m9CommandId(
      world.scope.worldId,
      world.scope.branchId,
      world.state.revision,
      'advance',
      commandSequence,
    );
    state.busy = true;
    state.busyReason = localizeM9Text('m9.world.advancing');
    state.activeAdvanceId = commandId;
    state.advanceProgress = localizeM9Text('m9.world.progress', {
      completed: 0,
      total: months,
      revision: world.state.revision,
      monthIndex: world.state.clock.monthIndex,
    });
    renderWorld();
    updateControls();
    try {
      const command = buildM9AdvanceCommand({
        commandId,
        actorId,
        expectedRevision: world.state.revision,
        months,
      });
      const result = await client.advance(command, (progress) => {
        if (disposed) return;
        state.advanceProgress = localizeM9Text('m9.world.progress', {
          completed: progress.completedMonths,
          total: progress.totalMonths,
          revision: progress.revision,
          monthIndex: progress.monthIndex,
        });
        worldProgress.textContent = state.advanceProgress;
      });
      if (disposed) return;
      if (result.status === 'rejected') {
        state.advanceProgress = localizeM9Text('m9.world.advanceRejected', {
          reason: localizeM9ErrorCode(result.code),
        });
        setStatus(localizeM9Text('m9.world.advanceRejected', {
          reason: localizeM9ErrorCode(result.code),
        }), 'bad');
        return;
      }
      if (result.status === 'duplicate') {
        setStatus(localizeM9Text('m9.world.duplicate'), 'idle');
        return;
      }
      await client.save();
      const next = await client.load(world.scope.worldId, world.scope.branchId);
      if (disposed) return;
      if (result.status === 'interrupted') {
        const reason = result.pauseReason === 'CONTROLLED_CHARACTER_DIED'
          ? localizeM9Text('m9.world.pauseControlledDied')
          : localizeM9Text('m9.character.unknown');
        state.advanceProgress = localizeM9Text('m9.world.advanceInterrupted', { months, reason });
        setStatus(state.advanceProgress, 'warn');
      } else if (result.status === 'cancelled') {
        state.advanceProgress = localizeM9Text('m9.world.advanceCancelled', {
          completed: result.monthsCompleted,
          total: result.monthsRequested,
        });
        setStatus(state.advanceProgress, 'warn');
      } else {
        state.advanceProgress = localizeM9Text('m9.world.advanced', { months });
        setStatus(state.advanceProgress, 'good');
      }
      await applyWorld(world.scope, next);
      await loadStoredList();
    } catch (error) {
      if (!disposed) {
        setStatus(localizeM9Text('m9.world.advanceRejected', { reason: describeM9Error(error) }), 'bad');
      }
    } finally {
      state.activeAdvanceId = null;
      state.busy = false;
      if (!disposed) {
        renderWorld();
        updateControls();
      }
    }
  }

  function runCancelAdvance(): void {
    if (state.activeAdvanceId === null) return;
    const commandId = state.activeAdvanceId;
    void client.cancel(commandId).catch(() => undefined);
  }

  async function runSave(): Promise<void> {
    if (state.busy || state.world === null) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.world.save');
    updateControls();
    try {
      const outcome = await client.save();
      if (disposed) return;
      setStatus(localizeM9Text('m9.world.saved', {
        revision: outcome.revision,
        checkpoint: outcome.checkpointCreated
          ? localizeM9Text('m9.world.checkpointCreated')
          : localizeM9Text('m9.world.checkpointNone'),
      }), 'good');
      await loadStoredList();
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.world.saveFailed', { reason: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  async function runWorldExport(): Promise<void> {
    if (state.busy || state.world === null) return;
    const world = state.world;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.world.export');
    updateControls();
    try {
      const result = await client.exportPortable(world.scope.worldId, world.scope.branchId);
      if (disposed) return;
      download(result.fileName, base64ToBytes(result.base64));
      state.worldExportText = localizeM9Text('m9.world.exported', {
        fileName: result.fileName,
        bytes: result.byteLength,
        encoding: localizeM9Text(result.encoding === 'gzip' ? 'm9.world.encoding.gzip' : 'm9.world.encoding.none'),
        sha: m9ShortHash(result.sha256),
      });
      setStatus(state.worldExportText, 'good');
      renderWorld();
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.world.exportFailed', { reason: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  async function runWorldImport(file: { arrayBuffer(): Promise<ArrayBuffer> }): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.world.importing');
    updateControls();
    try {
      const base64 = await m9FileToBase64(file);
      const imported = await client.importPortable(base64);
      if (disposed) return;
      await applyWorld({ worldId: imported.worldId, branchId: 'main' }, imported);
      setStatus(localizeM9Text('m9.world.imported', {
        month: imported.clock.monthIndex,
        revision: imported.revision,
      }), 'good');
      await loadStoredList();
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.world.importFailed', { reason: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  async function refreshCharacterRules(characterId: string): Promise<void> {
    if (state.busy || state.world === null) return;
    const world = state.world;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.status.loading');
    updateControls();
    try {
      const result = await client.query({ kind: 'character_rules', payload: { characterId } });
      if (disposed) return;
      if (result.kind !== 'character_rules') throw new Error(localizeM9Text('m9.error.generic'));
      state.world = {
        ...world,
        rules: { ...world.rules, selectedCharacterId: characterId, characterRules: result.value },
      };
      renderCharacterInspector();
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.status.loadFailed', { message: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  async function runValidateModFile(file: { arrayBuffer(): Promise<ArrayBuffer> }): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.mods.validating');
    updateControls();
    try {
      const base64 = await m9FileToBase64(file);
      const result = await client.validateMod(base64);
      if (disposed) return;
      state.validationLines = m9ValidationLines(result, resolver());
      renderValidationResult();
    } catch (error) {
      if (!disposed) {
        state.validationLines = [localizeM9Text('m9.mods.validateFailed', { reason: describeM9Error(error) })];
        renderValidationResult();
      }
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  async function runImportMod(file: { arrayBuffer(): Promise<ArrayBuffer>; name?: string }): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.mods.importing');
    updateControls();
    try {
      const base64 = await m9FileToBase64(file);
      const record = await client.installMod(base64, typeof file.name === 'string' ? file.name : undefined) as { readonly modId?: unknown };
      if (disposed) return;
      await refreshExtensions();
      const installedId = typeof record?.modId === 'string' ? record.modId : '';
      const installed = state.extensions?.mods.find((mod) => mod.modId === installedId);
      setStatus(localizeM9Text('m9.mods.imported', {
        name: installed?.displayName ?? localizeM9Text('m9.mods.reason.unknown'),
      }), 'good');
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.mods.importFailed', { reason: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  async function runToggleMod(mod: M9ModViewRow): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.mods.enable');
    updateControls();
    try {
      await client.setModEnabled(mod.modId, !mod.enabled);
      if (disposed) return;
      await refreshExtensions();
      setStatus(localizeM9Text(mod.enabled ? 'm9.mods.toggledOff' : 'm9.mods.toggledOn', { name: mod.displayName }), 'good');
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.mods.failed', { reason: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  async function runRemoveMod(mod: M9ModViewRow): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.mods.remove');
    updateControls();
    try {
      await client.removeMod(mod.modId);
      if (disposed) return;
      await refreshExtensions();
      setStatus(localizeM9Text('m9.mods.removed', { name: mod.displayName }), 'good');
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.mods.failed', { reason: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  async function runExportMod(mod: M9ModViewRow): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.mods.export');
    updateControls();
    try {
      const exported = await client.exportMod(mod.modId);
      if (disposed) return;
      download(exported.fileName, base64ToBytes(exported.base64));
      setStatus(localizeM9Text('m9.mods.exported', {
        name: mod.displayName,
        fileName: exported.fileName,
        bytes: exported.byteLength,
      }), 'good');
    } catch (error) {
      if (!disposed) setStatus(localizeM9Text('m9.mods.failed', { reason: describeM9Error(error) }), 'bad');
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Editor operations                                                       */
  /* ----------------------------------------------------------------------- */

  function runEditorPreview(): void {
    if (state.busy) return;
    const preview = m9EditorPreview(readEditorDraft());
    state.previewLines = preview.lines;
    renderEditorResults();
  }

  function runEditorValidate(): void {
    if (state.busy) return;
    const draft = readEditorDraft();
    const result = validateM9EditorDraft(draft);
    if (result.ok) {
      const labels = m9EditorLabelsFor(draft);
      state.validateLines = [
        localizeM9Text('m9.editor.validateOk', {
          hash: m9ShortHash(result.packageHash),
          contentHash: m9ShortHash(result.contentHash),
          scenario: labels.labelOfDefinition(result.scenarioId),
        }),
        ...result.warnings,
      ];
    } else {
      state.validateLines = [localizeM9Text('m9.editor.validateFailed', {
        reason: localizeM9ErrorCode(result.code),
      })];
    }
    renderEditorResults();
  }

  function runEditorExport(): void {
    if (state.busy) return;
    const result = exportM9EditorDraft(readEditorDraft());
    if (result.ok) {
      download(result.fileName, result.bytes);
      state.exportLines = [localizeM9Text('m9.editor.exported', {
        fileName: result.fileName,
        bytes: result.byteLength,
        sha: m9ShortHash(result.packageHash),
      })];
    } else {
      state.exportLines = [localizeM9Text('m9.editor.exportFailed', {
        reason: localizeM9ErrorCode(result.code),
      })];
    }
    renderEditorResults();
  }

  async function runEditorSandbox(): Promise<void> {
    if (state.busy) return;
    const draft = readEditorDraft();
    state.busy = true;
    state.busyReason = localizeM9Text('m9.editor.sandboxRunning');
    updateControls();
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    try {
      const result = runM9EditorSandbox(draft);
      if (disposed) return;
      state.sandboxLines = result.ok
        ? sandboxReportLines(result.report)
        : [localizeM9Text('m9.editor.sandboxFailed', { reason: localizeM9ErrorCode(result.code) })];
      renderEditorResults();
    } catch (error) {
      if (!disposed) {
        state.sandboxLines = [localizeM9Text('m9.editor.sandboxFailed', { reason: describeM9Error(error) })];
        renderEditorResults();
      }
    } finally {
      state.busy = false;
      if (!disposed) updateControls();
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Static gates and event wiring                                           */
  /* ----------------------------------------------------------------------- */

  registerStatic(modImportAction, () => m9BusyAvailability(flags()));
  registerStatic(modValidateAction, () => m9BusyAvailability(flags()));
  registerStatic(advanceAction, () => m9WorldAdvanceAvailability(
    state.world?.state ?? null,
    Number(monthsSelect.value) || 0,
    flags(),
  ));
  registerStatic(saveAction, () => m9WorldSaveAvailability(state.world?.state ?? null, flags()));
  registerStatic(worldExportAction, () => m9WorldExportAvailability(state.world?.state ?? null, flags()));
  registerStatic(worldImportAction, () => m9WorldImportAvailability(flags()));
  registerStatic(storedRefreshAction, () => m9BusyAvailability(flags()));
  registerStatic(traitAddAction, () => m9BusyAvailability(flags()));
  registerStatic(meterAddAction, () => m9BusyAvailability(flags()));
  registerStatic(conditionAddAction, () => m9BusyAvailability(flags()));
  registerStatic(choiceAddAction, () => m9BusyAvailability(flags()));
  registerStatic(textAddAction, () => m9BusyAvailability(flags()));
  registerStatic(previewAction, () => m9BusyAvailability(flags()));
  registerStatic(validateAction, () => m9BusyAvailability(flags()));
  registerStatic(sandboxAction, () => m9BusyAvailability(flags()));
  registerStatic(editorExportAction, () => m9BusyAvailability(flags()));

  backButton.addEventListener('click', () => {
    if (disposed) return;
    options.onBack();
  });

  modImportAction.button.addEventListener('click', () => modImportFile.click());
  modValidateAction.button.addEventListener('click', () => modValidateFile.click());
  modImportFile.addEventListener('change', () => {
    const file = modImportFile.files?.[0] ?? null;
    if (file === null) return;
    void (async () => {
      try {
        await runImportMod(file);
      } finally {
        modImportFile.value = '';
      }
    })();
  });
  modValidateFile.addEventListener('change', () => {
    const file = modValidateFile.files?.[0] ?? null;
    if (file === null) return;
    void (async () => {
      try {
        await runValidateModFile(file);
      } finally {
        modValidateFile.value = '';
      }
    })();
  });

  scenarioSeedInput.addEventListener('input', () => updateControls());

  advanceAction.button.addEventListener('click', () => void runAdvance());
  cancelAction.button.addEventListener('click', () => runCancelAdvance());
  monthsSelect.addEventListener('change', () => updateControls());
  saveAction.button.addEventListener('click', () => void runSave());
  worldExportAction.button.addEventListener('click', () => void runWorldExport());
  worldImportAction.button.addEventListener('click', () => worldImportFile.click());
  worldImportFile.addEventListener('change', () => {
    const file = worldImportFile.files?.[0] ?? null;
    if (file === null) return;
    void (async () => {
      try {
        await runWorldImport(file);
      } finally {
        worldImportFile.value = '';
      }
    })();
  });
  storedRefreshAction.button.addEventListener('click', () => {
    if (state.busy) return;
    state.busy = true;
    state.busyReason = localizeM9Text('m9.world.refreshing');
    updateControls();
    void loadStoredList().finally(() => {
      state.busy = false;
      if (!disposed) updateControls();
    });
  });

  characterSelect.addEventListener('change', () => {
    const characterId = characterSelect.value;
    if (characterId.length > 0) void refreshCharacterRules(characterId);
  });

  previewAction.button.addEventListener('click', () => runEditorPreview());
  validateAction.button.addEventListener('click', () => runEditorValidate());
  sandboxAction.button.addEventListener('click', () => void runEditorSandbox());
  editorExportAction.button.addEventListener('click', () => runEditorExport());

  /* ----------------------------------------------------------------------- */
  /* Mount                                                                   */
  /* ----------------------------------------------------------------------- */

  root.replaceChildren(view);
  renderMods();
  renderScenarios();
  renderStored();
  renderWorld();
  renderRules();
  renderHistory();
  renderCharacterInspector();
  renderEditorResults();
  updateControls();
  void (async () => {
    await refreshExtensions();
    await loadStoredList();
    if (!disposed && state.extensions !== null) setStatus(localizeM9Text('m9.status.ready'), 'idle');
  })();

  return () => {
    if (disposed) return;
    disposed = true;
    root.replaceChildren();
  };
}
