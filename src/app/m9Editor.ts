import {
  buildM9ContentRegistry,
  resolveM9ModSet,
  resolveM9Scenario,
  type M9InstalledMod,
  type M9ResolvedScenario,
} from '../modding/m9ModResolution';
import {
  M9_PACKAGE_FORMAT,
  M9_PACKAGE_FORMAT_VERSION,
  M9ModError,
  encodeM9ModPackage,
  validateM9ModPackage,
  type M9ModContent,
  type M9ModManifest,
  type M9ModPackageDraftInput,
  type M9ModTextEntry,
  type M9ModValidationOptions,
  type M9ValidatedModPackage,
} from '../modding/m9Package';
import { M7_ARTIFACT_BLUEPRINT_IDS } from '../simulation/core/m7Content';
import { M5_BLOODLINE_IDS, M5_OFFICE_IDS, M5_PROVINCE_IDS } from '../simulation/core/m5Types';
import { M9_EDITOR_SANDBOX_MONTHS, M9_EDITOR_SANDBOX_SEED } from '../simulation/rules/types';
import { CIVICS_KNOWLEDGE_IDS } from '../simulation/civics/types';
import {
  createM9ContentRegistry,
  M9_STANDARD_SCENARIO_ID,
} from '../simulation/core/m9Content';
import { advanceM9Month, type M9ArchiveBudgetContext } from '../simulation/core/m9Engine';
import { compareStableIds } from '../simulation/core/ids';
import { hashM9WorldState } from '../simulation/core/m9State';
import type { M9WorldState } from '../simulation/core/m9Types';
import { createM9ScenarioWorld } from '../simulation/core/m9WorldCreation';
import type { ContentDefinition, ContentRegistry, JsonValue } from '../simulation/core/registry';
import {
  M9_RULE_CAPABILITIES,
  M9_RULE_COMPARISON_OPS,
  M9_RULE_EFFECT_KINDS,
  M9_RULE_PREDICATE_KINDS,
  M9_RULE_TRIGGER_EVENT_TYPES,
  type M9Capability,
  type M9Effect,
  type M9Predicate,
  type M9RuleComparisonOp,
  type M9RuleDefinition,
  type M9RuleEffectKind,
  type M9RulePredicateKind,
  type M9Trigger,
} from '../simulation/rules/types';
import {
  localizeBloodlineId,
  localizeOfficeId,
  localizeProvinceId,
  localizeSkillId,
} from './localization';
import { localizeM6CharacterTemplateName, localizeM6KnowledgeName } from './m6Localization';
import { localizeM7ArtifactName } from './m7Localization';
import { localizeM9Text, type M9UiTextKey } from './m9Localization';

/* ------------------------------------------------------------------------- */
/* Draft model (structured form -> package)                                  */
/* ------------------------------------------------------------------------- */

export interface M9EditorTraitDraft {
  readonly defName: string;
  readonly label: string;
  readonly description?: string;
}

export interface M9EditorMeterDraft {
  readonly defName: string;
  readonly label: string;
  readonly description?: string;
  readonly min: number;
  readonly max: number;
  readonly initial: number;
}

export interface M9EditorCostDraft {
  readonly meterDefName: string;
  readonly amount: number;
}

export interface M9EditorChoiceDraft {
  readonly choiceId: string;
  readonly label: string;
  readonly needBP: number;
  readonly costBP: number;
  readonly cost?: readonly M9EditorCostDraft[];
  readonly when?: readonly M9Predicate[];
  readonly effects: readonly M9Effect[];
}

export interface M9EditorRuleDraft {
  readonly defName: string;
  readonly label: string;
  readonly description?: string;
  readonly trigger: M9Trigger;
  readonly appliesTo: M9RuleDefinition['appliesTo'];
  readonly capabilities: readonly M9Capability[];
  readonly conditions: readonly M9Predicate[];
  readonly needMeterDefName?: string;
  readonly choices: readonly M9EditorChoiceDraft[];
  readonly maxFiresPerWorld: number;
}

export interface M9EditorScenarioDraft {
  readonly defName: string;
  readonly label: string;
  readonly description: string;
  readonly baseRules: 'include' | 'exclude';
  readonly modIds?: readonly string[];
}

export interface M9EditorTextDraft {
  readonly key: string;
  readonly value: string;
}

export interface M9EditorDraft {
  readonly modId: string;
  readonly version: string;
  readonly mode: 'content' | 'scenario' | 'total-conversion';
  readonly name: string;
  readonly description: string;
  readonly scenario: M9EditorScenarioDraft;
  readonly traits: readonly M9EditorTraitDraft[];
  readonly meters: readonly M9EditorMeterDraft[];
  readonly rules: readonly M9EditorRuleDraft[];
  readonly texts?: readonly M9EditorTextDraft[];
}

export interface M9EditorOptionSpec {
  readonly value: string;
  readonly label: string;
}

export const M9_EDITOR_REFERENCE_KINDS = [
  'bloodline',
  'knowledge',
  'office',
  'province',
  'artifact',
  'skill',
] as const;
export type M9EditorReferenceKind = (typeof M9_EDITOR_REFERENCE_KINDS)[number];

/** Closed reference catalogs for form selects (values are ids, labels are zh-CN names). */
export interface M9EditorReferenceOptions {
  readonly bloodline: readonly M9EditorOptionSpec[];
  readonly knowledge: readonly M9EditorOptionSpec[];
  readonly office: readonly M9EditorOptionSpec[];
  readonly province: readonly M9EditorOptionSpec[];
  readonly artifact: readonly M9EditorOptionSpec[];
  readonly skill: readonly M9EditorOptionSpec[];
}

const SKILL_IDS = ['taijutsu', 'ninjutsu', 'genjutsu'] as const;

export function m9EditorReferenceOptions(): M9EditorReferenceOptions {
  return {
    bloodline: M5_BLOODLINE_IDS.map((id) => ({ value: id, label: localizeBloodlineId(id) })),
    knowledge: CIVICS_KNOWLEDGE_IDS.map((id) => ({ value: id, label: localizeM6KnowledgeName(id) })),
    office: M5_OFFICE_IDS.map((id) => ({ value: id, label: localizeOfficeId(id) })),
    province: M5_PROVINCE_IDS.map((id) => ({ value: id, label: localizeProvinceId(id) })),
    artifact: M7_ARTIFACT_BLUEPRINT_IDS.map((id) => ({ value: id, label: localizeM7ArtifactName(id) })),
    skill: SKILL_IDS.map((id) => ({ value: id, label: localizeSkillId(id) })),
  };
}

/** Qualifies a draft definition local name into `<modId>:<defName>`. */
export function m9EditorQualify(modId: string, defName: string): string {
  return `${modId}:${defName}`;
}

/* ------------------------------------------------------------------------- */
/* Closed-enum form builders (no free-form expressions)                      */
/* ------------------------------------------------------------------------- */

export interface M9EditorPredicateInput {
  readonly reference?: string;
  readonly op?: M9RuleComparisonOp;
  readonly value?: number;
  readonly negate?: boolean;
}

/** Maps every closed predicate kind onto a schema-valid predicate object. */
export function m9EditorBuildPredicate(
  kind: M9RulePredicateKind,
  input: M9EditorPredicateInput = {},
): M9Predicate {
  const negate = input.negate === true ? { negate: true as const } : {};
  const op = input.op ?? M9_RULE_COMPARISON_OPS[0];
  const value = input.value ?? 0;
  const reference = input.reference ?? '';
  switch (kind) {
    case 'character.living': return { kind, ...negate };
    case 'character.controlled': return { kind, ...negate };
    case 'character.ageMonths': return { kind, op, value, ...negate };
    case 'character.hasTrait': return { kind, traitId: reference, ...negate };
    case 'character.hasBloodline': return { kind, bloodlineId: reference, ...negate };
    case 'character.carriesKnowledge': return { kind, knowledgeId: reference, ...negate };
    case 'character.holdsArtifact':
      return reference.length > 0 ? { kind, artifactId: reference, ...negate } : { kind, ...negate };
    case 'character.holdsOffice':
      return reference.length > 0 ? { kind, officeId: reference, ...negate } : { kind, ...negate };
    case 'character.skillXp': return { kind, skillId: reference, op, value, ...negate };
    case 'character.meter': return { kind, meterId: reference, op, value, ...negate };
    case 'character.hasAwakened': return { kind, ...negate };
    case 'character.inProvince': return { kind, provinceId: reference, ...negate };
    case 'world.monthIndex': return { kind, op, value, ...negate };
    case 'world.traitCount': return { kind, traitId: reference, op, value, ...negate };
    case 'rule.fires': return { kind, op, value, ...negate };
  }
}

export interface M9EditorEffectInput {
  readonly reference?: string;
  readonly delta?: number;
}

/** Maps every closed effect kind onto a schema-valid effect object. */
export function m9EditorBuildEffect(kind: M9RuleEffectKind, input: M9EditorEffectInput = {}): M9Effect {
  const reference = input.reference ?? '';
  switch (kind) {
    case 'trait.add': return { kind, traitId: reference };
    case 'trait.remove': return { kind, traitId: reference };
    case 'meter.add': return { kind, meterId: reference, delta: input.delta ?? 0 };
  }
}

export type M9EditorPredicateReferenceKind = 'none' | 'trait' | 'meter' | M9EditorReferenceKind;

/** Which reference catalog a predicate kind draws its select options from. */
export function m9EditorPredicateReferenceKind(kind: M9RulePredicateKind): M9EditorPredicateReferenceKind {
  switch (kind) {
    case 'character.hasTrait':
    case 'world.traitCount':
      return 'trait';
    case 'character.meter':
      return 'meter';
    case 'character.hasBloodline':
      return 'bloodline';
    case 'character.carriesKnowledge':
      return 'knowledge';
    case 'character.holdsArtifact':
      return 'artifact';
    case 'character.holdsOffice':
      return 'office';
    case 'character.inProvince':
      return 'province';
    case 'character.skillXp':
      return 'skill';
    default:
      return 'none';
  }
}

/** `character.holdsArtifact` and `character.holdsOffice` accept an omitted reference. */
export function m9EditorPredicateReferenceOptional(kind: M9RulePredicateKind): boolean {
  return kind === 'character.holdsArtifact' || kind === 'character.holdsOffice';
}

/** Which reference catalog an effect draws its select options from. */
export function m9EditorEffectReferenceKind(kind: M9RuleEffectKind): 'trait' | 'meter' {
  return kind === 'meter.add' ? 'meter' : 'trait';
}

export function m9EditorTriggerFromValue(value: string): M9Trigger {
  if (value === 'monthly') return { kind: 'monthly' };
  if (value.startsWith('event:')) {
    const eventType = value.slice('event:'.length);
    const known = M9_RULE_TRIGGER_EVENT_TYPES.find((entry) => entry === eventType);
    if (known !== undefined) return { kind: 'event', eventTypes: [known] };
  }
  return { kind: 'monthly' };
}

/* ------------------------------------------------------------------------- */
/* Package assembly                                                          */
/* ------------------------------------------------------------------------- */

function textValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function textKeyPrefix(modId: string): string {
  return `${modId}:`;
}

export function m9EditorNameKey(modId: string): string {
  return `${textKeyPrefix(modId)}name.label`;
}

export function m9EditorDescriptionKey(modId: string): string {
  return `${textKeyPrefix(modId)}description.label`;
}

function scenarioLabelKey(modId: string, defName: string): string {
  return `${textKeyPrefix(modId)}scenario.${defName}.label`;
}

function scenarioDescriptionKey(modId: string, defName: string): string {
  return `${textKeyPrefix(modId)}scenario.${defName}.description`;
}

function traitLabelKey(modId: string, defName: string): string {
  return `${textKeyPrefix(modId)}trait.${defName}.label`;
}

function traitDescriptionKey(modId: string, defName: string): string {
  return `${textKeyPrefix(modId)}trait.${defName}.description`;
}

function meterLabelKey(modId: string, defName: string): string {
  return `${textKeyPrefix(modId)}meter.${defName}.label`;
}

function meterDescriptionKey(modId: string, defName: string): string {
  return `${textKeyPrefix(modId)}meter.${defName}.description`;
}

function ruleLabelKey(modId: string, defName: string): string {
  return `${textKeyPrefix(modId)}rule.${defName}.label`;
}

function ruleDescriptionKey(modId: string, defName: string): string {
  return `${textKeyPrefix(modId)}rule.${defName}.description`;
}

function choiceLabelKey(modId: string, ruleDefName: string, choiceId: string): string {
  return `${textKeyPrefix(modId)}choice.${ruleDefName}.${choiceId}.label`;
}

/** Synthesized text entries (keys derived from draft fields) plus user text rows. */
export function m9EditorTextEntries(draft: M9EditorDraft): readonly M9ModTextEntry[] {
  const modId = String(draft.modId);
  const entries: M9ModTextEntry[] = [];
  const push = (key: string, value: unknown): void => {
    entries.push({ locale: 'zh-CN', key, value: textValue(value) });
  };
  push(m9EditorNameKey(modId), draft.name);
  push(m9EditorDescriptionKey(modId), draft.description);
  push(scenarioLabelKey(modId, draft.scenario.defName), draft.scenario.label);
  push(scenarioDescriptionKey(modId, draft.scenario.defName), draft.scenario.description);
  for (const trait of draft.traits) {
    push(traitLabelKey(modId, trait.defName), trait.label);
    if (trait.description !== undefined) push(traitDescriptionKey(modId, trait.defName), trait.description);
  }
  for (const meter of draft.meters) {
    push(meterLabelKey(modId, meter.defName), meter.label);
    if (meter.description !== undefined) push(meterDescriptionKey(modId, meter.defName), meter.description);
  }
  for (const rule of draft.rules) {
    push(ruleLabelKey(modId, rule.defName), rule.label);
    if (rule.description !== undefined) push(ruleDescriptionKey(modId, rule.defName), rule.description);
    for (const choice of rule.choices) {
      push(choiceLabelKey(modId, rule.defName, choice.choiceId), choice.label);
    }
  }
  for (const entry of draft.texts ?? []) {
    entries.push({ locale: 'zh-CN', key: textValue(entry.key), value: textValue(entry.value) });
  }
  return entries;
}

function editorRuleData(draft: M9EditorDraft, rule: M9EditorRuleDraft): M9RuleDefinition {
  const modId = String(draft.modId);
  const choices = rule.choices.map((choice) => {
    const cost = choice.cost ?? [];
    const when = choice.when ?? [];
    return {
      choiceId: choice.choiceId,
      weights: { needBP: choice.needBP, costBP: choice.costBP },
      ...(cost.length === 0 ? {} : {
        cost: cost.map((entry) => ({
          meterId: m9EditorQualify(modId, entry.meterDefName),
          amount: entry.amount,
        })),
      }),
      ...(when.length === 0 ? {} : { when: [...when] }),
      effects: [...choice.effects],
    };
  });
  return {
    labelKey: ruleLabelKey(modId, rule.defName),
    ...(rule.description === undefined ? {} : { descriptionKey: ruleDescriptionKey(modId, rule.defName) }),
    trigger: rule.trigger,
    appliesTo: rule.appliesTo,
    capabilities: [...rule.capabilities],
    conditions: [...rule.conditions],
    ...(rule.needMeterDefName === undefined
      ? {}
      : { needMeterId: m9EditorQualify(modId, rule.needMeterDefName) }),
    choices,
    maxFiresPerWorld: rule.maxFiresPerWorld,
  };
}

function buildDraftPackageInput(draft: M9EditorDraft): M9ModPackageDraftInput {
  const modId = String(draft.modId);
  const version = String(draft.version);
  const definitions: ContentDefinition[] = [];
  const addDefinition = (id: string, kind: string, data: unknown): void => {
    definitions.push({ id, kind, version, data: data as JsonValue });
  };
  for (const trait of draft.traits) {
    const data: Record<string, JsonValue> = { labelKey: traitLabelKey(modId, trait.defName) };
    if (trait.description !== undefined) {
      data.descriptionKey = traitDescriptionKey(modId, trait.defName);
    }
    addDefinition(m9EditorQualify(modId, trait.defName), 'm9_trait', data);
  }
  for (const meter of draft.meters) {
    const data: Record<string, JsonValue> = {
      labelKey: meterLabelKey(modId, meter.defName),
      min: meter.min,
      max: meter.max,
      initial: meter.initial,
    };
    if (meter.description !== undefined) {
      data.descriptionKey = meterDescriptionKey(modId, meter.defName);
    }
    addDefinition(m9EditorQualify(modId, meter.defName), 'm9_meter', data);
  }
  for (const rule of draft.rules) {
    addDefinition(m9EditorQualify(modId, rule.defName), 'm9_rule', editorRuleData(draft, rule));
  }
  const scenarioData: Record<string, JsonValue> = {
    labelKey: scenarioLabelKey(modId, draft.scenario.defName),
    descriptionKey: scenarioDescriptionKey(modId, draft.scenario.defName),
    modIds: [...(draft.scenario.modIds ?? [modId])],
    baseRules: draft.scenario.baseRules,
  };
  addDefinition(m9EditorQualify(modId, draft.scenario.defName), 'm9_scenario', scenarioData);

  const capabilities: string[] = ['scenarios'];
  if (draft.traits.length > 0) capabilities.push('traits');
  if (draft.meters.length > 0) capabilities.push('meters');
  if (draft.rules.length > 0) capabilities.push('rules');

  return {
    format: M9_PACKAGE_FORMAT,
    formatVersion: M9_PACKAGE_FORMAT_VERSION,
    manifest: {
      id: modId,
      version,
      nameKey: m9EditorNameKey(modId),
      descriptionKey: m9EditorDescriptionKey(modId),
      mode: draft.mode,
      compatibleEngineRange: '>=0.11.0 <0.12.0',
      dependencies: [],
      conflicts: [],
      contentPackIds: [modId],
      capabilities: capabilities as M9ModManifest['capabilities'],
      overrides: [],
    },
    content: { packs: [{ id: modId, version, definitions }] },
    text: m9EditorTextEntries(draft),
  };
}

let baseRegistryCache: ContentRegistry | null = null;

function baseEditorRegistry(): ContentRegistry {
  baseRegistryCache ??= createM9ContentRegistry();
  return baseRegistryCache;
}

function baseResolvableDefinitions(): M9ModValidationOptions['resolvableDefinitions'] {
  return baseEditorRegistry().definitions().map((definition) => ({
    id: definition.id,
    kind: definition.kind,
    data: definition.data,
  }));
}

interface BuiltEditorPackage {
  readonly bytes: Uint8Array;
  readonly validated: M9ValidatedModPackage;
  readonly contentHash: string;
  readonly scenarioId: string;
  readonly resolved: M9ResolvedScenario;
  readonly registry: ContentRegistry;
}

function buildEditorPackage(draft: M9EditorDraft): BuiltEditorPackage {
  const bytes = encodeM9ModPackage(buildDraftPackageInput(draft));
  const validated = validateM9ModPackage(bytes, { resolvableDefinitions: baseResolvableDefinitions() });
  const base = baseEditorRegistry();
  const installed: M9InstalledMod[] = [{
    manifest: validated.manifest,
    content: validated.package.content as M9ModContent,
  }];
  const resolvedSet = resolveM9ModSet(installed, [validated.manifest.id]);
  const built = buildM9ContentRegistry(base, installed, resolvedSet.closureIds);
  const scenarioId = m9EditorQualify(String(draft.modId), draft.scenario.defName);
  const resolved = resolveM9Scenario(installed, scenarioId, base);
  return {
    bytes,
    validated,
    contentHash: built.manifestHash,
    scenarioId,
    resolved,
    registry: built.registry,
  };
}

export type M9EditorFailure = {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
};

function failureOf(error: unknown): M9EditorFailure {
  if (error instanceof M9ModError) return { ok: false, code: error.code, message: error.message };
  const code = typeof error === 'object' && error !== null && 'code' in error
    && typeof (error as { readonly code?: unknown }).code === 'string'
    ? (error as { readonly code: string }).code
    : 'UNKNOWN';
  return {
    ok: false,
    code,
    message: error instanceof Error ? error.message : String(error),
  };
}

export interface M9EditorValidateSuccess {
  readonly ok: true;
  readonly bytes: Uint8Array;
  readonly packageHash: string;
  readonly contentHash: string;
  readonly scenarioId: string;
  readonly manifest: M9ModManifest;
  readonly sanitizedCount: number;
  readonly warnings: readonly string[];
}

export type M9EditorValidateResult = M9EditorValidateSuccess | M9EditorFailure;

/** Validates the draft through the same `validateM9ModPackage` used by `validateMod`/`installMod`. */
export function validateM9EditorDraft(draft: M9EditorDraft): M9EditorValidateResult {
  try {
    const built = buildEditorPackage(draft);
    const sanitizedCount = built.validated.sanitizedCount;
    return {
      ok: true,
      bytes: built.bytes,
      packageHash: built.validated.packageHash,
      contentHash: built.contentHash,
      scenarioId: built.scenarioId,
      manifest: built.validated.manifest,
      sanitizedCount,
      warnings: sanitizedCount === 0
        ? []
        : [localizeM9Text('m9.editor.sanitizedWarning', { count: sanitizedCount })],
    };
  } catch (error) {
    return failureOf(error);
  }
}

export interface M9EditorExportSuccess {
  readonly ok: true;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly packageHash: string;
  readonly contentHash: string;
}

export type M9EditorExportResult = M9EditorExportSuccess | M9EditorFailure;

/** `<modId>-<version>.shinobi-mod.json`, illegal characters folded to `-`, total length ≤ 120. */
export function m9EditorPackageFileName(modId: unknown, version: unknown): string {
  const suffix = '.shinobi-mod.json';
  const raw = `${String(modId)}-${String(version)}`;
  const safe = raw
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  const body = (safe.length === 0 ? 'package' : safe).slice(0, 120 - suffix.length);
  return `${body}${suffix}`;
}

/** Encodes the draft to canonical package bytes after the shared validator accepts it. */
export function exportM9EditorDraft(draft: M9EditorDraft): M9EditorExportResult {
  try {
    const built = buildEditorPackage(draft);
    return {
      ok: true,
      fileName: m9EditorPackageFileName(draft.modId, draft.version),
      bytes: built.bytes,
      byteLength: built.bytes.byteLength,
      packageHash: built.validated.packageHash,
      contentHash: built.contentHash,
    };
  } catch (error) {
    return failureOf(error);
  }
}

/* ------------------------------------------------------------------------- */
/* Label resolver for draft-side previews and sandbox reports                */
/* ------------------------------------------------------------------------- */

export interface M9EditorLabels {
  readonly labelOfKey: (key: string) => string;
  readonly labelOfDefinition: (definitionId: string) => string;
  readonly labelOfChoice: (ruleId: string, choiceId: string) => string;
}

export function m9EditorLabelsFor(draft: M9EditorDraft): M9EditorLabels {
  const modId = String(draft.modId);
  const textByKey = new Map<string, string>();
  for (const entry of m9EditorTextEntries(draft)) {
    if (entry.key.length > 0) textByKey.set(entry.key, entry.value);
  }
  const labelKeyByDefinition = new Map<string, string>();
  labelKeyByDefinition.set(M9_STANDARD_SCENARIO_ID, 'm9.scenarios.standard.label');
  labelKeyByDefinition.set(
    m9EditorQualify(modId, draft.scenario.defName),
    scenarioLabelKey(modId, draft.scenario.defName),
  );
  for (const trait of draft.traits) {
    labelKeyByDefinition.set(m9EditorQualify(modId, trait.defName), traitLabelKey(modId, trait.defName));
  }
  for (const meter of draft.meters) {
    labelKeyByDefinition.set(m9EditorQualify(modId, meter.defName), meterLabelKey(modId, meter.defName));
  }
  for (const rule of draft.rules) {
    labelKeyByDefinition.set(m9EditorQualify(modId, rule.defName), ruleLabelKey(modId, rule.defName));
  }
  const labelOfKey = (key: string): string => {
    const value = textByKey.get(key);
    return value !== undefined && value.trim().length > 0
      ? value
      : localizeM9Text('m9.editor.previewUnknown');
  };
  const labelOfDefinition = (definitionId: string): string => {
    if (definitionId === M9_STANDARD_SCENARIO_ID) return localizeM9Text('m9.scenarios.standard.label');
    const key = labelKeyByDefinition.get(definitionId);
    return key === undefined ? localizeM9Text('m9.rules.unknownName') : labelOfKey(key);
  };
  const labelOfChoice = (ruleId: string, choiceId: string): string => {
    const separator = ruleId.indexOf(':');
    const packId = separator === -1 ? modId : ruleId.slice(0, separator);
    const ruleLocal = separator === -1 ? ruleId : ruleId.slice(separator + 1);
    const keys = [
      choiceLabelKey(packId, ruleLocal, choiceId),
      `${packId}:choice.${choiceId}.label`,
    ];
    for (const key of keys) {
      const value = textByKey.get(key);
      if (value !== undefined && value.trim().length > 0) return value;
    }
    return localizeM9Text('m9.rules.unknownChoice');
  };
  return { labelOfKey, labelOfDefinition, labelOfChoice };
}

/* ------------------------------------------------------------------------- */
/* Preview (zh-CN sentences, no raw ids)                                     */
/* ------------------------------------------------------------------------- */

export interface M9EditorPreviewRule {
  readonly label: string;
  readonly lines: readonly string[];
}

export interface M9EditorPreview {
  readonly lines: readonly string[];
  readonly rules: readonly M9EditorPreviewRule[];
}

type ReferenceLabelMaps = Readonly<Record<M9EditorReferenceKind, ReadonlyMap<string, string>>>;

function referenceLabelMaps(): ReferenceLabelMaps {
  const options = m9EditorReferenceOptions();
  const mapOf = (items: readonly M9EditorOptionSpec[]): ReadonlyMap<string, string> =>
    new Map(items.map((item) => [item.value, item.label] as const));
  return {
    bloodline: mapOf(options.bloodline),
    knowledge: mapOf(options.knowledge),
    office: mapOf(options.office),
    province: mapOf(options.province),
    artifact: mapOf(options.artifact),
    skill: mapOf(options.skill),
  };
}

function referenceLabel(kind: M9EditorReferenceKind, id: string, maps: ReferenceLabelMaps): string {
  return maps[kind].get(id) ?? localizeM9Text('m9.editor.refUnknown');
}

function opLabel(op: M9RuleComparisonOp): string {
  return localizeM9Text(`m9.editor.op.${op}` as M9UiTextKey);
}

function previewPredicate(predicate: M9Predicate, labels: M9EditorLabels, refs: ReferenceLabelMaps): string {
  let text: string;
  switch (predicate.kind) {
    case 'character.living':
      text = localizeM9Text('m9.editor.predicate.character.living');
      break;
    case 'character.controlled':
      text = localizeM9Text('m9.editor.predicate.character.controlled');
      break;
    case 'character.ageMonths':
      text = localizeM9Text('m9.editor.predicate.character.ageMonths', {
        op: opLabel(predicate.op),
        value: predicate.value,
      });
      break;
    case 'character.hasTrait':
      text = localizeM9Text('m9.editor.predicate.character.hasTrait', {
        ref: labels.labelOfDefinition(predicate.traitId),
      });
      break;
    case 'character.hasBloodline':
      text = localizeM9Text('m9.editor.predicate.character.hasBloodline', {
        ref: referenceLabel('bloodline', predicate.bloodlineId, refs),
      });
      break;
    case 'character.carriesKnowledge':
      text = localizeM9Text('m9.editor.predicate.character.carriesKnowledge', {
        ref: referenceLabel('knowledge', predicate.knowledgeId, refs),
      });
      break;
    case 'character.holdsArtifact':
      text = predicate.artifactId === undefined
        ? localizeM9Text('m9.editor.predicate.holdsArtifactAny')
        : localizeM9Text('m9.editor.predicate.character.holdsArtifact', {
          ref: referenceLabel('artifact', predicate.artifactId, refs),
        });
      break;
    case 'character.holdsOffice':
      text = predicate.officeId === undefined
        ? localizeM9Text('m9.editor.predicate.holdsOfficeAny')
        : localizeM9Text('m9.editor.predicate.character.holdsOffice', {
          ref: referenceLabel('office', predicate.officeId, refs),
        });
      break;
    case 'character.skillXp':
      text = localizeM9Text('m9.editor.predicate.character.skillXp', {
        ref: referenceLabel('skill', predicate.skillId, refs),
        op: opLabel(predicate.op),
        value: predicate.value,
      });
      break;
    case 'character.meter':
      text = localizeM9Text('m9.editor.predicate.character.meter', {
        ref: labels.labelOfDefinition(predicate.meterId),
        op: opLabel(predicate.op),
        value: predicate.value,
      });
      break;
    case 'character.hasAwakened':
      text = localizeM9Text('m9.editor.predicate.character.hasAwakened');
      break;
    case 'character.inProvince':
      text = localizeM9Text('m9.editor.predicate.character.inProvince', {
        ref: referenceLabel('province', predicate.provinceId, refs),
      });
      break;
    case 'world.monthIndex':
      text = localizeM9Text('m9.editor.predicate.world.monthIndex', {
        op: opLabel(predicate.op),
        value: predicate.value,
      });
      break;
    case 'world.traitCount':
      text = localizeM9Text('m9.editor.predicate.world.traitCount', {
        ref: labels.labelOfDefinition(predicate.traitId),
        op: opLabel(predicate.op),
        value: predicate.value,
      });
      break;
    case 'rule.fires':
      text = localizeM9Text('m9.editor.predicate.rule.fires', {
        op: opLabel(predicate.op),
        value: predicate.value,
      });
      break;
  }
  return predicate.negate === true
    ? localizeM9Text('m9.editor.predicate.negate', { text })
    : text;
}

function previewEffect(effect: M9Effect, labels: M9EditorLabels): string {
  switch (effect.kind) {
    case 'trait.add':
      return localizeM9Text('m9.editor.effect.trait.add', { ref: labels.labelOfDefinition(effect.traitId) });
    case 'trait.remove':
      return localizeM9Text('m9.editor.effect.trait.remove', { ref: labels.labelOfDefinition(effect.traitId) });
    case 'meter.add':
      return localizeM9Text('m9.editor.effect.meter.add', {
        ref: labels.labelOfDefinition(effect.meterId),
        delta: effect.delta,
      });
  }
}

function previewChoice(
  draft: M9EditorDraft,
  rule: M9EditorRuleDraft,
  choice: M9EditorChoiceDraft,
  labels: M9EditorLabels,
  refs: ReferenceLabelMaps,
): string {
  const modId = String(draft.modId);
  const cost = choice.cost ?? [];
  const costs = cost.length === 0
    ? localizeM9Text('m9.editor.previewChoiceNoCost')
    : cost.map((entry) => localizeM9Text('m9.editor.costItem', {
      meter: labels.labelOfDefinition(m9EditorQualify(modId, entry.meterDefName)),
      amount: entry.amount,
    })).join(localizeM9Text('m9.editor.listSeparator'));
  const effects = choice.effects.length === 0
    ? localizeM9Text('m9.editor.previewChoiceNoEffects')
    : choice.effects.map((effect) => previewEffect(effect, labels))
      .join(localizeM9Text('m9.editor.listSeparator'));
  const base = localizeM9Text('m9.editor.previewChoice', {
    label: choice.label.trim().length > 0
      ? choice.label
      : (labels.labelOfChoice(m9EditorQualify(modId, rule.defName), choice.choiceId)),
    needBP: choice.needBP,
    costBP: choice.costBP,
    costs,
    effects,
  });
  const when = choice.when ?? [];
  if (when.length === 0) return base;
  return `${base}${localizeM9Text('m9.editor.previewChoiceWhen', {
    conditions: when.map((predicate) => previewPredicate(predicate, labels, refs))
      .join(localizeM9Text('m9.editor.previewConditionJoiner')),
  })}`;
}

function triggerPreviewLabel(trigger: M9Trigger): string {
  if (trigger.kind === 'monthly') return localizeM9Text('m9.editor.trigger.monthly');
  return trigger.eventTypes.map((type) =>
    localizeM9Text(`m9.editor.trigger.event.${type}` as M9UiTextKey))
    .join(localizeM9Text('m9.editor.listSeparator'));
}

export function m9EditorPreview(draft: M9EditorDraft): M9EditorPreview {
  const labels = m9EditorLabelsFor(draft);
  const refs = referenceLabelMaps();
  const lines: string[] = [];
  const mods = (draft.scenario.modIds ?? [draft.modId]).map((id) =>
    id === draft.modId
      ? (draft.name.trim().length > 0 ? draft.name : localizeM9Text('m9.editor.previewUnknown'))
      : localizeM9Text('m9.editor.previewUnknown'));
  lines.push(localizeM9Text('m9.editor.previewScenario', {
    label: draft.scenario.label.trim().length > 0
      ? draft.scenario.label
      : labels.labelOfKey(scenarioLabelKey(String(draft.modId), draft.scenario.defName)),
    description: draft.scenario.description.trim().length > 0
      ? draft.scenario.description
      : localizeM9Text('m9.editor.previewUnknown'),
    baseRules: localizeM9Text(`m9.editor.baseRules.${draft.scenario.baseRules}` as M9UiTextKey),
    mods: mods.length === 0
      ? localizeM9Text('m9.scenarios.modClosureEmpty')
      : mods.join(localizeM9Text('m9.editor.listSeparator')),
  }));
  if (draft.traits.length > 0) {
    lines.push(localizeM9Text('m9.editor.previewTraits', {
      items: draft.traits.map((trait) => labels.labelOfDefinition(m9EditorQualify(draft.modId, trait.defName)))
        .join(localizeM9Text('m9.editor.listSeparator')),
    }));
  }
  if (draft.meters.length > 0) {
    lines.push(localizeM9Text('m9.editor.previewMeters', {
      items: draft.meters.map((meter) => localizeM9Text('m9.editor.previewMeterItem', {
        label: labels.labelOfDefinition(m9EditorQualify(draft.modId, meter.defName)),
        min: meter.min,
        max: meter.max,
        initial: meter.initial,
      })).join(localizeM9Text('m9.editor.listSeparator')),
    }));
  }
  lines.push(localizeM9Text('m9.editor.previewTexts', { count: m9EditorTextEntries(draft).length }));

  const rules: M9EditorPreviewRule[] = [];
  for (const rule of draft.rules) {
    const ruleId = m9EditorQualify(String(draft.modId), rule.defName);
    const label = rule.label.trim().length > 0 ? rule.label : labels.labelOfDefinition(ruleId);
    const conditions = rule.conditions.length === 0
      ? localizeM9Text('m9.editor.previewConditionNone')
      : rule.conditions.map((predicate) => previewPredicate(predicate, labels, refs))
        .join(localizeM9Text('m9.editor.previewConditionJoiner'));
    const choices = rule.choices.length === 0
      ? localizeM9Text('m9.editor.previewChoicesEmpty')
      : rule.choices.map((choice) => previewChoice(draft, rule, choice, labels, refs))
        .join(localizeM9Text('m9.editor.listSeparator'));
    const ruleLines = [
      localizeM9Text('m9.editor.previewRuleHeading', { label }),
      localizeM9Text('m9.editor.previewTrigger', { trigger: triggerPreviewLabel(rule.trigger) }),
      localizeM9Text('m9.editor.previewAppliesTo', {
        appliesTo: localizeM9Text(`m9.editor.appliesTo.${rule.appliesTo}` as M9UiTextKey),
      }),
      localizeM9Text('m9.editor.previewCapabilities', {
        capabilities: rule.capabilities
          .map((capability) => localizeM9Text(`m9.editor.capabilityLabel.${capability}` as M9UiTextKey))
          .join(localizeM9Text('m9.editor.listSeparator')),
      }),
      localizeM9Text('m9.editor.previewConditions', { conditions }),
      localizeM9Text('m9.editor.previewChoices', { choices }),
      localizeM9Text('m9.editor.previewMaxFires', { max: rule.maxFiresPerWorld }),
    ];
    rules.push({ label, lines: ruleLines });
    lines.push(...ruleLines);
  }
  if (rules.length === 0) lines.push(localizeM9Text('m9.editor.previewNoRules'));
  return { lines, rules };
}

/* ------------------------------------------------------------------------- */
/* Isolated in-memory sandbox (createM9ScenarioWorld + 12 advanceM9Month)    */
/* ------------------------------------------------------------------------- */

export interface M9EditorSandboxMonthRow {
  readonly monthIndex: number;
  readonly ruleFired: number;
  readonly traitsAdded: number;
  readonly traitsRemoved: number;
  readonly meterChanges: number;
}

export interface M9EditorSandboxTraitChange {
  readonly characterId: string;
  readonly characterLabel: string;
  readonly traitId: string;
  readonly traitLabel: string;
  readonly change: 'added' | 'removed';
}

export interface M9EditorSandboxMeterChange {
  readonly characterId: string;
  readonly characterLabel: string;
  readonly meterId: string;
  readonly meterLabel: string;
  readonly before: number;
  readonly after: number;
}

export interface M9EditorSandboxReport {
  readonly seed: string;
  readonly months: readonly M9EditorSandboxMonthRow[];
  readonly ruleFiredTotal: number;
  readonly traitChanges: readonly M9EditorSandboxTraitChange[];
  readonly meterChanges: readonly M9EditorSandboxMeterChange[];
  readonly finalMonthIndex: number;
  readonly finalRevision: number;
  readonly finalHash: string;
}

export type M9EditorSandboxResult =
  | { readonly ok: true; readonly report: M9EditorSandboxReport }
  | M9EditorFailure;

function sandboxCharacterName(state: M9WorldState, characterId: string): string {
  const character = state.characters.find((entry) => String(entry.characterId) === characterId);
  if (character === undefined) return localizeM9Text('m9.character.unknown');
  const base = localizeM6CharacterTemplateName(character.templateId);
  const peers = state.characters
    .filter((entry) => localizeM6CharacterTemplateName(entry.templateId) === base)
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
  if (peers.length <= 1) return base;
  const index = peers.findIndex((entry) => String(entry.characterId) === characterId) + 1;
  return localizeM9Text('m9.character.nameDisambiguated', { name: base, index });
}

function editorNextArchive(state: M9WorldState): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const contractFactsById: Record<string, {
    headRevision: number;
    terminalSettlement: null;
    deliveryReceipt: null;
  }> = {};
  for (const contract of state.contracts) {
    contractFactsById[String(contract.contractId)] = {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    };
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById,
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => String(contract.contractId)).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1)
        .length,
    },
  };
}

function sortedTraitIds(state: M9WorldState, characterId: string): readonly string[] {
  return [...(state.rules.traitIdsByCharacterId[characterId] ?? [])].sort(compareStableIds);
}

function meterMap(state: M9WorldState, characterId: string): Readonly<Record<string, number>> {
  return state.rules.metersByCharacterId[characterId] ?? {};
}

function runSandboxMonths(
  seed: string,
  scenario: M9ResolvedScenario,
  registry: ContentRegistry,
  meterInitials: ReadonlyMap<string, number>,
  labels: M9EditorLabels,
): M9EditorSandboxReport {
  const initial = createM9ScenarioWorld({ seed, scenario, closureRegistry: registry });
  let state = initial;
  const months: M9EditorSandboxMonthRow[] = [];
  for (let month = 1; month <= M9_EDITOR_SANDBOX_MONTHS; month += 1) {
    const outcome = advanceM9Month({
      state,
      archive: editorNextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status === 'rejected') {
      const rejection = new Error(`sandbox month ${month} rejected: ${outcome.result.message}`) as Error & { code: string };
      rejection.code = outcome.result.code;
      throw rejection;
    }
    const events = 'events' in outcome.result ? outcome.result.events : [];
    let ruleFired = 0;
    let traitsAdded = 0;
    let traitsRemoved = 0;
    let meterChanges = 0;
    for (const event of events) {
      if (event.type !== 'rule_fired') continue;
      ruleFired += 1;
      traitsAdded += event.payload.outcomes.traitsAdded.length;
      traitsRemoved += event.payload.outcomes.traitsRemoved.length;
      meterChanges += event.payload.outcomes.meterChanges.length;
    }
    months.push({ monthIndex: month, ruleFired, traitsAdded, traitsRemoved, meterChanges });
    state = outcome.state;
  }

  const traitChanges: M9EditorSandboxTraitChange[] = [];
  const meterChanges: M9EditorSandboxMeterChange[] = [];
  const characterIds = new Set<string>([
    ...Object.keys(initial.rules.traitIdsByCharacterId),
    ...Object.keys(state.rules.traitIdsByCharacterId),
    ...Object.keys(initial.rules.metersByCharacterId),
    ...Object.keys(state.rules.metersByCharacterId),
  ]);
  for (const characterId of [...characterIds].sort(compareStableIds)) {
    const characterLabel = sandboxCharacterName(state, characterId);
    const beforeTraits = new Set(sortedTraitIds(initial, characterId));
    const afterTraits = new Set(sortedTraitIds(state, characterId));
    for (const traitId of [...new Set([...beforeTraits, ...afterTraits])].sort(compareStableIds)) {
      if (beforeTraits.has(traitId) === afterTraits.has(traitId)) continue;
      traitChanges.push({
        characterId,
        characterLabel,
        traitId,
        traitLabel: labels.labelOfDefinition(traitId),
        change: beforeTraits.has(traitId) ? 'removed' : 'added',
      });
    }
    const beforeMeters = meterMap(initial, characterId);
    const afterMeters = meterMap(state, characterId);
    const meterIds = new Set([...Object.keys(beforeMeters), ...Object.keys(afterMeters)]);
    for (const meterId of [...meterIds].sort(compareStableIds)) {
      const before = beforeMeters[meterId] ?? meterInitials.get(meterId) ?? 0;
      const after = afterMeters[meterId] ?? meterInitials.get(meterId) ?? 0;
      if (before === after) continue;
      meterChanges.push({
        characterId,
        characterLabel,
        meterId,
        meterLabel: labels.labelOfDefinition(meterId),
        before,
        after,
      });
    }
  }
  return {
    seed,
    months,
    ruleFiredTotal: months.reduce((sum, row) => sum + row.ruleFired, 0),
    traitChanges,
    meterChanges,
    finalMonthIndex: state.clock.monthIndex,
    finalRevision: state.revision,
    finalHash: hashM9WorldState(state),
  };
}

function draftMeterInitials(draft: M9EditorDraft): ReadonlyMap<string, number> {
  const modId = String(draft.modId);
  return new Map(draft.meters.map((meter) =>
    [m9EditorQualify(modId, meter.defName), meter.initial] as const));
}

/**
 * Runs the isolated sandbox: validates the draft, builds the closure registry,
 * creates an in-memory scenario world with the fixed seed and advances 12
 * months. No client, persistence, IndexedDB or localStorage calls are made.
 */
export function runM9EditorSandbox(draft: M9EditorDraft): M9EditorSandboxResult {
  let built: BuiltEditorPackage;
  try {
    built = buildEditorPackage(draft);
  } catch (error) {
    return failureOf(error);
  }
  try {
    const report = runSandboxMonths(
      M9_EDITOR_SANDBOX_SEED,
      built.resolved,
      built.registry,
      draftMeterInitials(draft),
      m9EditorLabelsFor(draft),
    );
    return { ok: true, report };
  } catch (error) {
    return failureOf(error);
  }
}

/** Closed predicate/effect kinds re-exported for form option rendering. */
export const M9_EDITOR_PREDICATE_KINDS = M9_RULE_PREDICATE_KINDS;
export const M9_EDITOR_EFFECT_KINDS = M9_RULE_EFFECT_KINDS;
export const M9_EDITOR_CAPABILITIES = M9_RULE_CAPABILITIES;
