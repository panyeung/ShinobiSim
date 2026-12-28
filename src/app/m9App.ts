import type { M9ModMode } from '../modding/m9Package';
import type { M9ScenarioListItem, M9WorldListItem } from '../persistence/m9Store';
import { deriveStableId, compareStableIds } from '../simulation/core/ids';
import { m9CommandSchema } from '../simulation/core/m9Commands';
import type { M9RulesOverview, M9CharacterRulesResult } from '../simulation/core/m9Queries';
import type { M9WorldState } from '../simulation/core/m9Types';
import type { M9HistoricalStartMonths } from '../simulation/core/m9WorldCreation';
import {
  base64ToBytes,
  bytesToBase64,
  type M9AdvanceCommand,
  type M9AdvanceProgress,
  type M9AdvanceResult,
  type M9CreateWorldResult,
  type M9EngineQuery,
  type M9EngineQueryResult,
  type M9ExportResult,
  type M9ModListItem,
  type M9ValidateModResult,
} from '../workers/m9Protocol';
import type { M9SaveOutcome } from '../persistence/m9Store';
import { localizeM6CharacterTemplateName } from './m6Localization';
import {
  localizeM9ErrorCode,
  localizeM9Text,
  M9_UI_TEXT,
  M9_UI_TEXT_KEYS,
  type M9UiTextKey,
} from './m9Localization';

/* ------------------------------------------------------------------------- */
/* Client port and view data                                                 */
/* ------------------------------------------------------------------------- */

export interface M9ClientPort {
  create(
    seed: string,
    professionId?: string | null,
    historicalStartMonths?: M9HistoricalStartMonths,
    onProgress?: (progress: M9AdvanceProgress) => void,
    commandId?: string,
    scenarioId?: string,
    modIds?: readonly string[],
  ): Promise<M9CreateWorldResult>;
  load(worldId: string, branchId: string): Promise<M9WorldState>;
  listStored(): Promise<M9WorldListItem[]>;
  save(): Promise<M9SaveOutcome>;
  advance(command: M9AdvanceCommand, onProgress?: (progress: M9AdvanceProgress) => void): Promise<M9AdvanceResult>;
  cancel(commandId: string): Promise<boolean>;
  query(query: M9EngineQuery): Promise<M9EngineQueryResult>;
  exportPortable(worldId: string, branchId: string): Promise<M9ExportResult>;
  importPortable(base64: string): Promise<M9WorldState>;
  validateMod(base64: string): Promise<M9ValidateModResult>;
  installMod(base64: string, fileName?: string): Promise<unknown>;
  listMods(): Promise<M9ModListItem[]>;
  removeMod(modId: string): Promise<boolean>;
  setModEnabled(modId: string, enabled: boolean): Promise<unknown>;
  exportMod(modId: string): Promise<{ readonly fileName: string; readonly base64: string; readonly sha256: string; readonly byteLength: number }>;
  listScenarios(): Promise<M9ScenarioListItem[]>;
  close(): void;
}

export interface M9Scope {
  readonly worldId: string;
  readonly branchId: string;
}

export interface M9ActionFlags {
  readonly busy: boolean;
}

export interface M9Availability {
  readonly enabled: boolean;
  readonly reason: string;
}

export interface M9OptionSpec {
  readonly value: string;
  readonly label: string;
}

export function m9FileToBase64(file: { arrayBuffer(): Promise<ArrayBuffer> }): Promise<string> {
  return file.arrayBuffer().then((buffer) => bytesToBase64(new Uint8Array(buffer)));
}

export function m9ShortHash(hash: string): string {
  const bare = hash.startsWith('sha256:') ? hash.slice('sha256:'.length) : hash;
  return bare.length <= 16 ? bare : `${bare.slice(0, 16)}…`;
}

export function m9FormatTimestamp(epochMs: number): string {
  const date = new Date(epochMs);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/* ------------------------------------------------------------------------- */
/* Label resolution (never shows raw definition ids or localization keys)   */
/* ------------------------------------------------------------------------- */

export interface M9LabelResolver {
  readonly resolveKey: (key: string) => string;
  readonly resolveDefinition: (definitionId: string) => string;
  readonly resolveChoice: (ruleId: string, choiceId: string) => string;
  readonly resolveMod: (modId: string) => string;
  readonly hasKey: (key: string) => boolean;
}

interface ParsedPackageLabels {
  readonly texts: ReadonlyMap<string, string>;
  readonly labelKeys: ReadonlyMap<string, string>;
}

const EMPTY_PACKAGE_LABELS: ParsedPackageLabels = {
  texts: new Map<string, string>(),
  labelKeys: new Map<string, string>(),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseExportedPackageLabels(base64: string): ParsedPackageLabels {
  try {
    const bytes = base64ToBytes(base64);
    const doc: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!isRecord(doc)) return EMPTY_PACKAGE_LABELS;
    const texts = new Map<string, string>();
    if (Array.isArray(doc.text)) {
      for (const entry of doc.text) {
        if (isRecord(entry) && typeof entry.key === 'string' && typeof entry.value === 'string') {
          texts.set(entry.key, entry.value);
        }
      }
    }
    const labelKeys = new Map<string, string>();
    const content = doc.content;
    if (isRecord(content) && Array.isArray(content.packs)) {
      for (const pack of content.packs) {
        if (!isRecord(pack) || !Array.isArray(pack.definitions)) continue;
        for (const definition of pack.definitions) {
          if (!isRecord(definition) || typeof definition.id !== 'string') continue;
          const data = definition.data;
          if (isRecord(data) && typeof data.labelKey === 'string') {
            labelKeys.set(definition.id, data.labelKey);
          }
        }
      }
    }
    return { texts, labelKeys };
  } catch {
    return EMPTY_PACKAGE_LABELS;
  }
}

function createLabelResolver(
  modItems: readonly M9ModListItem[],
  packages: ReadonlyMap<string, ParsedPackageLabels>,
): M9LabelResolver {
  const textByKey = new Map<string, string>();
  for (const key of M9_UI_TEXT_KEYS) textByKey.set(key, M9_UI_TEXT[key]);
  const labelKeyByDefinition = new Map<string, string>();
  labelKeyByDefinition.set('shinobi-m9:scenario-standard', 'm9.scenarios.standard.label');
  for (const parsed of packages.values()) {
    for (const [key, value] of parsed.texts) {
      if (value.trim().length > 0) textByKey.set(key, value);
    }
    for (const [id, labelKey] of parsed.labelKeys) labelKeyByDefinition.set(id, labelKey);
  }
  const modNameByModId = new Map<string, string>();
  for (const item of modItems) {
    const name = textByKey.get(item.manifest.nameKey);
    if (name !== undefined && name.trim().length > 0) modNameByModId.set(item.modId, name);
  }
  const resolveKey = (key: string): string => {
    const value = textByKey.get(key);
    return value !== undefined && value.trim().length > 0
      ? value
      : localizeM9Text('m9.rules.unknownName');
  };
  const resolveDefinition = (definitionId: string): string => {
    const labelKey = labelKeyByDefinition.get(definitionId);
    return labelKey === undefined ? localizeM9Text('m9.rules.unknownName') : resolveKey(labelKey);
  };
  const resolveChoice = (ruleId: string, choiceId: string): string => {
    const separator = ruleId.indexOf(':');
    const packId = separator === -1 ? ruleId : ruleId.slice(0, separator);
    const ruleLocal = separator === -1 ? '' : ruleId.slice(separator + 1);
    const keys = [
      `${packId}:choice.${ruleLocal}.${choiceId}.label`,
      `${packId}:choice.${choiceId}.label`,
    ];
    for (const key of keys) {
      const value = textByKey.get(key);
      if (value !== undefined && value.trim().length > 0) return value;
    }
    return localizeM9Text('m9.rules.unknownChoice');
  };
  const resolveMod = (modId: string): string => {
    const name = modNameByModId.get(modId);
    return name ?? localizeM9Text('m9.mods.reason.unknown');
  };
  return {
    resolveKey,
    resolveDefinition,
    resolveChoice,
    resolveMod,
    hasKey: (key: string): boolean => {
      const value = textByKey.get(key);
      return value !== undefined && value.trim().length > 0;
    },
  };
}

/** Resolver used before the first extensions fetch completes (UI keys + placeholders only). */
export const M9_FALLBACK_LABEL_RESOLVER: M9LabelResolver = createLabelResolver([], new Map());

/* ------------------------------------------------------------------------- */
/* Extensions data (mods list, scenario list, label resolver)               */
/* ------------------------------------------------------------------------- */

export function m9ModModeLabel(mode: string): string {
  return localizeM9Text(`m9.mods.mode.${mode}`);
}

export function m9BaseRulesLabel(baseRules: 'include' | 'exclude'): string {
  return localizeM9Text(`m9.scenarios.baseRules.${baseRules}` as M9UiTextKey);
}

export interface M9ModViewRow {
  readonly modId: string;
  readonly displayName: string;
  readonly description: string;
  readonly version: string;
  readonly mode: M9ModMode;
  readonly modeLabel: string;
  readonly enabled: boolean;
  readonly enabledLabel: string;
  readonly packageByteLength: number;
  readonly packageHash: string;
  readonly shortHash: string;
  readonly fileName: string;
  readonly installedAt: string;
}

export interface M9ScenarioViewRow {
  readonly scenarioId: string;
  readonly label: string;
  readonly description: string;
  readonly mode: M9ModMode | 'standard';
  readonly modeLabel: string;
  readonly baseRules: 'include' | 'exclude';
  readonly baseRulesLabel: string;
  readonly modClosureLabels: readonly string[];
  readonly modClosureReady: boolean;
  readonly isStandard: boolean;
  readonly reason: string;
}

export interface M9ExtensionsData {
  readonly mods: readonly M9ModViewRow[];
  readonly scenarios: readonly M9ScenarioViewRow[];
  readonly resolver: M9LabelResolver;
}

export async function m9FetchExtensions(client: M9ClientPort): Promise<M9ExtensionsData> {
  const [modItems, scenarioItems] = await Promise.all([client.listMods(), client.listScenarios()]);
  const packages = new Map<string, ParsedPackageLabels>();
  for (const item of modItems) {
    try {
      const exported = await client.exportMod(item.modId);
      packages.set(item.modId, parseExportedPackageLabels(exported.base64));
    } catch {
      packages.set(item.modId, EMPTY_PACKAGE_LABELS);
    }
  }
  const resolver = createLabelResolver(modItems, packages);
  const mods: M9ModViewRow[] = modItems.map((item) => ({
    modId: item.modId,
    displayName: resolver.resolveKey(item.manifest.nameKey),
    description: resolver.resolveKey(item.manifest.descriptionKey),
    version: item.version,
    mode: item.mode,
    modeLabel: m9ModModeLabel(item.mode),
    enabled: item.enabled,
    enabledLabel: item.enabled ? localizeM9Text('m9.mods.enabled') : localizeM9Text('m9.mods.disabled'),
    packageByteLength: item.packageByteLength,
    packageHash: item.packageHash,
    shortHash: m9ShortHash(item.packageHash),
    fileName: item.fileName,
    installedAt: m9FormatTimestamp(item.installedAtEpochMs),
  }));
  const scenarios: M9ScenarioViewRow[] = scenarioItems.map((scenario) => {
    const reason = scenario.modClosureReady
      ? ''
      : localizeM9Text('m9.scenarios.reason.closureNotReady', {
        reason: scenario.reasonCode === undefined
          ? localizeM9Text('m9.reason.notReady')
          : localizeM9ErrorCode(scenario.reasonCode),
      });
    return {
      scenarioId: scenario.scenarioId,
      label: resolver.resolveKey(scenario.labelKey),
      description: resolver.resolveKey(scenario.descriptionKey),
      mode: scenario.mode,
      modeLabel: m9ModModeLabel(scenario.mode),
      baseRules: scenario.baseRules,
      baseRulesLabel: m9BaseRulesLabel(scenario.baseRules),
      modClosureLabels: scenario.modIds.map((modId) => resolver.resolveMod(modId)),
      modClosureReady: scenario.modClosureReady,
      isStandard: scenario.mode === 'standard',
      reason,
    };
  });
  return { mods, scenarios, resolver };
}

/* ------------------------------------------------------------------------- */
/* Availability gates (zh-CN reasons rendered via aria-describedby)          */
/* ------------------------------------------------------------------------- */

const ALLOWED: M9Availability = { enabled: true, reason: '' };

function blocked(key: M9UiTextKey): M9Availability {
  return { enabled: false, reason: localizeM9Text(key) };
}

export function m9BusyAvailability(flags: M9ActionFlags): M9Availability {
  return flags.busy ? blocked('m9.reason.busy') : ALLOWED;
}

export function m9ScenarioCreateAvailability(
  scenario: M9ScenarioViewRow | null,
  seed: string,
  flags: M9ActionFlags,
): M9Availability {
  if (flags.busy) return blocked('m9.reason.busy');
  if (scenario === null) return blocked('m9.scenarios.reason.notFound');
  if (!scenario.modClosureReady) {
    return {
      enabled: false,
      reason: scenario.reason.length > 0 ? scenario.reason : localizeM9Text('m9.reason.notReady'),
    };
  }
  if (seed.trim().length === 0) return blocked('m9.scenarios.reason.needSeed');
  return ALLOWED;
}

/** D59 structural widening: only the fields these helpers read. */
type M9CharacterLike = {
  readonly characterId: string;
  readonly templateId: string;
  readonly status: string;
};
type M9CharacterState = { readonly characters: readonly M9CharacterLike[] };

export function m9WorldAdvanceAvailability(
  state: (M9CharacterState & {
    readonly politics: { readonly controlledCharacterId: string | null };
  }) | null,
  months: number,
  flags: M9ActionFlags,
): M9Availability {
  if (flags.busy) return blocked('m9.reason.busy');
  if (state === null) return blocked('m9.world.reason.noWorld');
  if (!(M9_ADVANCE_MONTH_OPTIONS as readonly number[]).includes(months)) {
    return blocked('m9.world.reason.invalidMonths');
  }
  const controlled = state.politics.controlledCharacterId;
  const actor = controlled === null
    ? undefined
    : state.characters.find((character) => String(character.characterId) === String(controlled));
  if (actor === undefined || actor.status !== 'living') return blocked('m9.world.reason.noActor');
  return ALLOWED;
}

export function m9WorldSaveAvailability(state: object | null, flags: M9ActionFlags): M9Availability {
  if (flags.busy) return blocked('m9.reason.busy');
  if (state === null) return blocked('m9.world.reason.noWorld');
  return ALLOWED;
}

export function m9WorldExportAvailability(state: object | null, flags: M9ActionFlags): M9Availability {
  if (flags.busy) return blocked('m9.reason.busy');
  if (state === null) return blocked('m9.world.reason.noWorld');
  return ALLOWED;
}

export function m9WorldImportAvailability(flags: M9ActionFlags): M9Availability {
  return flags.busy ? blocked('m9.reason.busy') : ALLOWED;
}

/* ------------------------------------------------------------------------- */
/* Command builders                                                          */
/* ------------------------------------------------------------------------- */

export const M9_ADVANCE_MONTH_OPTIONS = [1, 3, 12] as const;

export function m9AdvanceMonthOptions(): readonly M9OptionSpec[] {
  return M9_ADVANCE_MONTH_OPTIONS.map((months) => ({
    value: String(months),
    label: localizeM9Text('m9.world.monthOption', { months }),
  }));
}

export function m9CommandId(
  worldId: string,
  branchId: string,
  revision: number,
  kind: string,
  sequence: number,
): string {
  return deriveStableId('cmd', `m9-ui|${worldId}|${branchId}|${revision}|${kind}|${sequence}`);
}

export interface M9AdvanceCommandInput {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly months: number;
}

export function buildM9AdvanceCommand(input: M9AdvanceCommandInput): M9AdvanceCommand {
  const parsed = m9CommandSchema.parse({
    kind: 'advance',
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    payload: { months: input.months, interruptionPolicy: 'important-events' },
  });
  if (parsed.kind !== 'advance') throw new Error(localizeM9Text('m9.error.generic'));
  return parsed;
}

/* ------------------------------------------------------------------------- */
/* World rules data, overview, history and the character rules inspector    */
/* ------------------------------------------------------------------------- */

export interface M9CharacterOption {
  readonly characterId: string;
  readonly name: string;
}

export function m9CharacterDisplayName(state: M9CharacterState, characterId: string | null | undefined): string {
  if (characterId === null || characterId === undefined) return localizeM9Text('m9.character.none');
  const character = state.characters.find((entry) => String(entry.characterId) === characterId);
  if (!character) return localizeM9Text('m9.character.unknown');
  const base = localizeM6CharacterTemplateName(character.templateId);
  const peers = state.characters
    .filter((entry) => localizeM6CharacterTemplateName(entry.templateId) === base)
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
  if (peers.length <= 1) return base;
  const index = peers.findIndex((entry) => String(entry.characterId) === characterId) + 1;
  return localizeM9Text('m9.character.nameDisambiguated', { name: base, index });
}

export function m9CharacterOptions(state: M9CharacterState): readonly M9CharacterOption[] {
  return state.characters
    .filter((character) => character.status === 'living')
    .slice()
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))
    .map((character) => ({
      characterId: String(character.characterId),
      name: m9CharacterDisplayName(state, String(character.characterId)),
    }));
}

export interface M9WorldRulesData {
  readonly state: M9WorldState;
  readonly overview: M9RulesOverview;
  readonly characters: readonly M9CharacterOption[];
  readonly selectedCharacterId: string;
  readonly characterRules: M9CharacterRulesResult;
}

export async function m9FetchWorldRules(
  client: M9ClientPort,
  state: M9WorldState,
  preferredCharacterId?: string,
): Promise<M9WorldRulesData> {
  const overviewResult = await client.query({ kind: 'rules_overview' });
  if (overviewResult.kind !== 'rules_overview') throw new Error(localizeM9Text('m9.error.generic'));
  const characters = m9CharacterOptions(state);
  const controlled = state.politics.controlledCharacterId === null
    ? null
    : String(state.politics.controlledCharacterId);
  const selectedCharacterId = preferredCharacterId !== undefined
    && characters.some((character) => character.characterId === preferredCharacterId)
    ? preferredCharacterId
    : characters.find((character) => character.characterId === controlled)?.characterId
      ?? characters[0]?.characterId
      ?? '';
  let characterRules: M9CharacterRulesResult = { traits: [], meters: [] };
  if (selectedCharacterId.length > 0) {
    const result = await client.query({
      kind: 'character_rules',
      payload: { characterId: selectedCharacterId },
    });
    if (result.kind !== 'character_rules') throw new Error(localizeM9Text('m9.error.generic'));
    characterRules = result.value;
  }
  return {
    state,
    overview: overviewResult.value,
    characters,
    selectedCharacterId,
    characterRules,
  };
}

export interface M9RulesOverviewView {
  readonly scenarioLabel: string;
  readonly baseRulesLabel: string;
  readonly ruleCount: number;
  readonly traitDefinitionCount: number;
  readonly meterDefinitionCount: number;
  readonly firesThisMonth: number;
  readonly fireRows: readonly { readonly label: string; readonly fires: number; readonly max: number }[];
  readonly activeTraitLabels: readonly string[];
  readonly historyGap: boolean;
}

export function m9RulesOverviewView(
  overview: M9RulesOverview,
  resolver: M9LabelResolver,
): M9RulesOverviewView {
  return {
    scenarioLabel: resolver.resolveKey(overview.scenarioLabelKey),
    baseRulesLabel: m9BaseRulesLabel(overview.baseRules),
    ruleCount: overview.ruleCount,
    traitDefinitionCount: overview.traitDefinitionCount,
    meterDefinitionCount: overview.meterDefinitionCount,
    firesThisMonth: overview.firesThisMonth,
    fireRows: overview.fireCounts.map((row) => ({
      label: resolver.resolveKey(row.labelKey),
      fires: row.fires,
      max: row.maxFiresPerWorld,
    })),
    activeTraitLabels: overview.activeTraits.map((traitId) => resolver.resolveDefinition(traitId)),
    historyGap: overview.historyGap !== null,
  };
}

export interface M9RuleHistoryRow {
  readonly sequence: number;
  readonly monthIndex: number;
  readonly text: string;
  readonly ruleLabel: string;
  readonly characterName: string;
  readonly choiceLabel: string;
  readonly scoreBP: number;
  readonly tie: boolean;
  readonly outcomes: readonly string[];
}

export function m9RuleHistoryRows(
  state: M9WorldState,
  resolver: M9LabelResolver,
): readonly M9RuleHistoryRow[] {
  const rows: M9RuleHistoryRow[] = [];
  for (const event of state.events) {
    if (event.type !== 'rule_fired') continue;
    const payload = event.payload;
    const ruleLabel = resolver.resolveDefinition(payload.ruleId);
    const characterName = m9CharacterDisplayName(state, payload.characterId);
    const choiceLabel = resolver.resolveChoice(payload.ruleId, payload.choiceId);
    const base = localizeM9Text('m9.rules.historyRow', {
      month: event.monthIndex,
      rule: ruleLabel,
      character: characterName,
      choice: choiceLabel,
      score: payload.scoreBP,
    });
    const outcomes: string[] = [];
    for (const traitId of payload.outcomes.traitsAdded) {
      outcomes.push(localizeM9Text('m9.rules.historyOutcomeTraitAdded', {
        trait: resolver.resolveDefinition(traitId),
      }));
    }
    for (const traitId of payload.outcomes.traitsRemoved) {
      outcomes.push(localizeM9Text('m9.rules.historyOutcomeTraitRemoved', {
        trait: resolver.resolveDefinition(traitId),
      }));
    }
    for (const change of payload.outcomes.meterChanges) {
      outcomes.push(localizeM9Text('m9.rules.historyOutcomeMeter', {
        meter: resolver.resolveDefinition(change.meterId),
        before: change.before,
        after: change.after,
      }));
    }
    rows.push({
      sequence: event.sequence,
      monthIndex: event.monthIndex,
      text: payload.tie ? `${base}${localizeM9Text('m9.rules.historyTie')}` : base,
      ruleLabel,
      characterName,
      choiceLabel,
      scoreBP: payload.scoreBP,
      tie: payload.tie,
      outcomes,
    });
  }
  return rows;
}

export interface M9CharacterRulesView {
  readonly found: boolean;
  readonly traits: readonly string[];
  readonly meters: readonly string[];
  readonly message: string;
}

export function m9CharacterRulesView(
  result: M9CharacterRulesResult,
  resolver: M9LabelResolver,
): M9CharacterRulesView {
  if ('error' in result) {
    return {
      found: false,
      traits: [],
      meters: [],
      message: localizeM9Text('m9.rules.character.notFound'),
    };
  }
  return {
    found: true,
    traits: result.traits.map((row) => resolver.resolveKey(row.labelKey)),
    meters: result.meters.map((row) => localizeM9Text('m9.rules.character.meterRow', {
      meter: resolver.resolveKey(row.labelKey),
      value: row.value,
      min: row.min,
      max: row.max,
      initial: row.initial,
    })),
    message: '',
  };
}

/** zh-CN lines for a `validateMod` result (no raw keys/ids, closed code table). */
export function m9ValidationLines(
  result: M9ValidateModResult,
  resolver: M9LabelResolver,
): readonly string[] {
  if (!result.ok) {
    return [localizeM9Text('m9.mods.validateFailed', { reason: localizeM9ErrorCode(result.code) })];
  }
  const lines: string[] = [];
  const name = resolver.hasKey(result.manifest.nameKey)
    ? resolver.resolveKey(result.manifest.nameKey)
    : localizeM9Text('m9.mods.reason.unknown');
  lines.push(localizeM9Text('m9.mods.validateOk', {
    name,
    version: result.manifest.version,
    hash: m9ShortHash(result.packageHash),
    contentHash: m9ShortHash(result.contentHash),
    closure: result.closure.length,
  }));
  if (result.sanitizedCount > 0) {
    lines.push(localizeM9Text('m9.mods.sanitizedWarning', { count: result.sanitizedCount }));
  }
  return lines;
}
