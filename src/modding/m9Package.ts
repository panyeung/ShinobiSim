import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

import { canonicalJson, sha256Hex } from '../simulation/core/hash';
import type { ContentPack } from '../simulation/core/registry';
import {
  M9_ENGINE_VERSION,
  M9_MOD_ERROR_CODES,
  type M9ModErrorCode,
} from '../simulation/core/m9Types';
import {
  M9_DEFINITION_ID_PATTERN,
  M9_MAX_CHOICES_PER_RULE,
  M9_MAX_CHOICE_WHEN,
  M9_MAX_CONDITIONS_PER_RULE,
  M9_MAX_COSTS_PER_CHOICE,
  M9_MAX_EFFECTS_PER_CHOICE,
  M9_MAX_LABEL_KEY_LENGTH,
  M9_MAX_METERS_DEFINED,
  M9_MAX_RULES_ACTIVE,
  M9_MAX_TRAITS_DEFINED,
  M9_RULE_CAPABILITIES,
  m9EffectSchema,
  m9MeterDefinitionSchema,
  m9PredicateSchema,
  m9RuleDefinitionSchema,
  m9ScenarioDefinitionSchema,
  m9TraitDefinitionSchema,
  m9TriggerSchema,
  type M9Capability,
  type M9Effect,
  type M9Predicate,
  type M9RuleDefinition,
  type M9ScenarioDefinition,
} from '../simulation/rules/types';

// ---------------------------------------------------------------------------
// M9 mod package format (design §3.3, §6.1–§6.4, §8.4, I-36, I-40)
//
// Pure module: no persistence, workers, app, engine, clock, RNG, storage,
// network or eval. Validation never writes; callers own persistence.
// ---------------------------------------------------------------------------

export { M9_MOD_ERROR_CODES };
export type { M9ModErrorCode };

export const M9_PACKAGE_FORMAT = 'shinobi-mod' as const;
export const M9_PACKAGE_FORMAT_VERSION = 1 as const;

export const M9_MAX_PACKAGE_FILE_BYTES = 1_048_576;
export const M9_MAX_PACKAGE_PACKS = 4;
export const M9_MAX_PACKAGE_DEFINITIONS = 128;
export const M9_MAX_PACKAGE_FILES = 64;
export const M9_MAX_PACKAGE_DEPENDENCIES = 16;
export const M9_MAX_PACKAGE_CONFLICTS = 16;
export const M9_MAX_PACKAGE_OVERRIDES = 8;
export const M9_MAX_PACKAGE_ASSETS = 16;
export const M9_MAX_PACKAGE_ASSET_BYTES = 65_536;
export const M9_MAX_PACKAGE_ASSETS_TOTAL_BYTES = 524_288;
export const M9_MAX_PACKAGE_ASSET_DIMENSION = 512;
export const M9_MAX_PACKAGE_TEXT_ENTRIES = 128;
export const M9_MAX_PACKAGE_TEXT_VALUE_CHARS = 512;
export const M9_MAX_MODS_INSTALLED = 16;
export const M9_MAX_MODS_PER_WORLD = 8;
export const M9_MAX_DEPENDENCY_DEPTH = 6;

export const M9_MAX_PACKAGE_JSON_DEPTH = 32;
export const M9_MAX_PACKAGE_JSON_KEYS = 512;
export const M9_MAX_PACKAGE_JSON_ARRAY_LENGTH = 1_024;

export const M9_MOD_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/u;
export const M9_MOD_VERSION_PATTERN = /^\d+\.\d+\.\d+$/u;
export const M9_MOD_ENGINE_RANGE_PATTERN = /^>=\d+\.\d+\.\d+ <\d+\.\d+\.\d+$/u;
export const M9_MOD_TEXT_KEY_PATTERN = /^[a-z][a-z0-9-]*:[A-Za-z0-9._-]{1,64}$/u;
export const M9_MOD_ASSET_PATH_PATTERN = /^assets\/[a-z][a-z0-9._-]{0,47}\.png$/u;
export const M9_MOD_FILE_PATH_PATTERN = /^(content|assets|text)\/[a-z][a-z0-9._/-]{0,95}$/u;
export const M9_MOD_PNG_MAGIC = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const);

export const M9_MOD_CAPABILITIES = Object.freeze(['rules', 'traits', 'meters', 'scenarios'] as const);
export type M9ModCapability = (typeof M9_MOD_CAPABILITIES)[number];

export const M9_MOD_DEFINITION_KINDS = Object.freeze([
  'm9_rule', 'm9_trait', 'm9_meter', 'm9_scenario',
] as const);
export type M9ModDefinitionKind = (typeof M9_MOD_DEFINITION_KINDS)[number];

export const M9_MOD_FROZEN_NAMESPACES = Object.freeze([
  'core', 'shinobi-m1', 'shinobi-m2', 'shinobi-m3', 'shinobi-m4',
  'shinobi-m5', 'shinobi-m6', 'shinobi-m7', 'shinobi-m8', 'shinobi-m9',
] as const);

export type M9ModMode = 'content' | 'scenario' | 'total-conversion';
const M9_MOD_MODES: readonly M9ModMode[] = ['content', 'scenario', 'total-conversion'];

export interface M9ModDependency {
  readonly id: string;
  readonly versionRange: string;
}
export interface M9ModOverride {
  readonly target: string;
  readonly with: string;
}
export interface M9ModFile {
  readonly path: string;
  readonly sha256: string;
}
export interface M9ModManifest {
  readonly id: string;
  readonly version: string;
  readonly nameKey: string;
  readonly descriptionKey: string;
  readonly mode: M9ModMode;
  readonly compatibleEngineRange: string;
  readonly dependencies: readonly M9ModDependency[];
  readonly conflicts: readonly string[];
  readonly contentPackIds: readonly string[];
  readonly capabilities: readonly M9ModCapability[];
  readonly overrides: readonly M9ModOverride[];
  readonly files: readonly M9ModFile[];
}
export interface M9ModAsset {
  readonly path: string;
  readonly sha256: string;
  readonly bytesBase64: string;
}
export interface M9ModTextEntry {
  readonly locale: 'zh-CN';
  readonly key: string;
  readonly value: string;
}
export interface M9ModContent {
  readonly packs: readonly ContentPack[];
}
export interface M9ModPackage {
  readonly format: typeof M9_PACKAGE_FORMAT;
  readonly formatVersion: typeof M9_PACKAGE_FORMAT_VERSION;
  readonly manifest: M9ModManifest;
  readonly content: M9ModContent;
  readonly assets: readonly M9ModAsset[];
  readonly text: readonly M9ModTextEntry[];
}

/** Authoring/draft shape accepted by `encodeM9ModPackage`; hashes and files are computed by the packager. */
export interface M9ModPackageDraftInput {
  readonly format: typeof M9_PACKAGE_FORMAT;
  readonly formatVersion: typeof M9_PACKAGE_FORMAT_VERSION;
  readonly manifest: Omit<M9ModManifest, 'files'> & { readonly files?: readonly M9ModFile[] };
  readonly content: M9ModContent;
  readonly assets?: readonly { readonly path: string; readonly bytesBase64: string; readonly sha256?: string }[];
  readonly text?: readonly M9ModTextEntry[];
}

export interface M9ModResolvableDefinition {
  readonly id: string;
  readonly kind: string;
  readonly data?: unknown;
}

/** Caller-supplied context that resolves references outside this package (base content plus mod closure). */
export interface M9ModValidationOptions {
  readonly resolvableDefinitions?: readonly M9ModResolvableDefinition[];
  readonly localizationKeys?: readonly string[];
}

export interface M9ValidatedModPackage {
  readonly package: M9ModPackage;
  readonly manifest: M9ModManifest;
  readonly packageHash: string;
  readonly packHashes: readonly string[];
  readonly textHash: string;
  readonly sanitizedCount: number;
}

export interface M9SanitizedText {
  readonly value: string;
  readonly sanitized: boolean;
  readonly codePointLength: number;
}

export class M9ModError extends Error {
  readonly code: M9ModErrorCode;
  readonly path?: string;

  constructor(code: M9ModErrorCode, message: string, path?: string) {
    super(`${code}: ${message}`);
    this.name = 'M9ModError';
    this.code = code;
    this.path = path;
  }
}

function fail(code: M9ModErrorCode, message: string, path?: string): never {
  throw new M9ModError(code, message, path);
}

// ---------------------------------------------------------------------------
// Text sanitization (design §6.2, I-40)
// ---------------------------------------------------------------------------

function isDisallowedTextCodePoint(codePoint: number): boolean {
  if (codePoint === 0x09 || codePoint === 0x0a) return false;
  if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)) return true;
  if (codePoint === 0x200e || codePoint === 0x200f) return true;
  if (codePoint >= 0x202a && codePoint <= 0x202e) return true;
  return codePoint >= 0x2066 && codePoint <= 0x2069;
}

/** NFC normalizes and strips C0/C1 controls (keeping \n and \t) plus bidi overrides. */
export function sanitizeM9ModText(input: string): M9SanitizedText {
  const normalized = input.normalize('NFC');
  let value = '';
  let codePointLength = 0;
  for (const char of normalized) {
    const codePoint = char.codePointAt(0)!;
    if (isDisallowedTextCodePoint(codePoint)) continue;
    value += char;
    codePointLength += 1;
  }
  return { value, sanitized: value !== input, codePointLength };
}

// ---------------------------------------------------------------------------
// Base64 (strict, canonical) and binary hashing for PNG assets
// ---------------------------------------------------------------------------

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_INDEX: ReadonlyMap<string, number> = new Map(
  [...BASE64_ALPHABET].map((char, index) => [char, index] as const),
);

function encodeBase64(bytes: Uint8Array): string {
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index]!;
    const hasB1 = index + 1 < bytes.length;
    const hasB2 = index + 2 < bytes.length;
    const b1 = hasB1 ? bytes[index + 1]! : 0;
    const b2 = hasB2 ? bytes[index + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    output += BASE64_ALPHABET[(triple >>> 18) & 63]!;
    output += BASE64_ALPHABET[(triple >>> 12) & 63]!;
    output += hasB1 ? BASE64_ALPHABET[(triple >>> 6) & 63]! : '=';
    output += hasB2 ? BASE64_ALPHABET[triple & 63]! : '=';
  }
  return output;
}

function decodeBase64Strict(text: string): Uint8Array | null {
  if (text.length === 0 || text.length % 4 !== 0) return null;
  let pad = 0;
  if (text.endsWith('==')) pad = 2;
  else if (text.endsWith('=')) pad = 1;
  const byteLength = (text.length / 4) * 3 - pad;
  const output = new Uint8Array(byteLength);
  let outIndex = 0;
  for (let index = 0; index < text.length; index += 4) {
    const last = index + 4 === text.length;
    const c0 = text[index]!;
    const c1 = text[index + 1]!;
    const c2 = text[index + 2]!;
    const c3 = text[index + 3]!;
    const v0 = BASE64_INDEX.get(c0);
    const v1 = BASE64_INDEX.get(c1);
    if (v0 === undefined || v1 === undefined) return null;
    let v2 = 0;
    let v3 = 0;
    if (c2 === '=' || c3 === '=') {
      if (!last || c2 === '=' && c3 !== '=') return null;
      if (c2 === '=') {
        if ((v1 & 0x0f) !== 0) return null;
      } else {
        const value2 = BASE64_INDEX.get(c2);
        if (value2 === undefined || (value2 & 0x03) !== 0) return null;
        v2 = value2;
      }
    } else {
      const value2 = BASE64_INDEX.get(c2);
      const value3 = BASE64_INDEX.get(c3);
      if (value2 === undefined || value3 === undefined) return null;
      v2 = value2;
      v3 = value3;
    }
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIndex < byteLength) output[outIndex++] = (triple >>> 16) & 0xff;
    if (outIndex < byteLength) output[outIndex++] = (triple >>> 8) & 0xff;
    if (outIndex < byteLength) output[outIndex++] = triple & 0xff;
  }
  return output;
}

function sha256BytesHex(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

// ---------------------------------------------------------------------------
// Small validation helpers
// ---------------------------------------------------------------------------

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/u;
const MANIFEST_KEYS = [
  'id', 'version', 'nameKey', 'descriptionKey', 'mode', 'compatibleEngineRange',
  'dependencies', 'conflicts', 'contentPackIds', 'capabilities', 'overrides', 'files',
] as const;
const TOP_LEVEL_KEYS = ['format', 'formatVersion', 'manifest', 'content', 'assets', 'text'] as const;
const PACK_KEYS = ['id', 'version', 'definitions'] as const;
const DEFINITION_KEYS = ['id', 'kind', 'version', 'data'] as const;
const ASSET_KEYS = ['path', 'sha256', 'bytesBase64'] as const;
const TEXT_KEYS = ['locale', 'key', 'value'] as const;
const RULE_REQUIRED_KEYS = [
  'labelKey', 'trigger', 'appliesTo', 'capabilities', 'conditions', 'choices', 'maxFiresPerWorld',
] as const;
const RULE_KEYS = [...RULE_REQUIRED_KEYS, 'descriptionKey', 'needMeterId'] as const;
const CHOICE_KEYS = ['choiceId', 'weights', 'cost', 'when', 'effects'] as const;
const LOGICAL_TEXT_PATH = 'text/zh-CN.json';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function assertAllowedKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  code: M9ModErrorCode,
  path: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) fail(code, `unexpected field ${key}`, `${path}.${key}`);
  }
}

function assertExactKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  code: M9ModErrorCode,
  path: string,
): void {
  assertAllowedKeys(record, allowed, code, path);
  for (const key of allowed) {
    if (!Object.hasOwn(record, key)) fail(code, `missing field ${key}`, `${path}.${key}`);
  }
}

/** `Object.hasOwn` lookup on null-prototype maps is avoided by using Map for all id lookups. */
function namespaceOf(definitionId: string): string {
  return definitionId.slice(0, definitionId.indexOf(':'));
}

function isFrozenNamespace(namespace: string): boolean {
  return (M9_MOD_FROZEN_NAMESPACES as readonly string[]).includes(namespace);
}

type Version = readonly [number, number, number];
const VERSION_COMPONENT_MAX = 65_535;

function parseVersion(value: string): Version | null {
  if (!M9_MOD_VERSION_PATTERN.test(value)) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const numbers = parts.map((part) => Number.parseInt(part, 10));
  if (numbers.some((part) => !Number.isInteger(part) || part < 0 || part > VERSION_COMPONENT_MAX)) {
    return null;
  }
  return [numbers[0]!, numbers[1]!, numbers[2]!];
}

function parseVersionRange(value: string): { readonly lo: Version; readonly hi: Version } | null {
  if (!M9_MOD_ENGINE_RANGE_PATTERN.test(value)) return null;
  const match = /^>=(\d+\.\d+\.\d+) <(\d+\.\d+\.\d+)$/u.exec(value);
  if (match === null) return null;
  const lo = parseVersion(match[1]!);
  const hi = parseVersion(match[2]!);
  if (lo === null || hi === null) return null;
  return { lo, hi };
}

function compareVersions(left: Version, right: Version): number {
  for (let index = 0; index < 3; index += 1) {
    if (left[index]! !== right[index]!) return left[index]! < right[index]! ? -1 : 1;
  }
  return 0;
}

function versionInRange(version: Version, range: { readonly lo: Version; readonly hi: Version }): boolean {
  return compareVersions(version, range.lo) >= 0 && compareVersions(version, range.hi) < 0;
}

// ---------------------------------------------------------------------------
// Complexity guard (design §6.2)
// ---------------------------------------------------------------------------

function assertJsonComplexity(value: unknown, depth = 1, path = 'package'): void {
  if (depth > M9_MAX_PACKAGE_JSON_DEPTH) {
    fail('MOD_TOO_COMPLEX', `JSON nesting depth exceeds ${M9_MAX_PACKAGE_JSON_DEPTH}`, path);
  }
  if (Array.isArray(value)) {
    if (value.length > M9_MAX_PACKAGE_JSON_ARRAY_LENGTH) {
      fail('MOD_TOO_COMPLEX', `JSON array length exceeds ${M9_MAX_PACKAGE_JSON_ARRAY_LENGTH}`, path);
    }
    for (let index = 0; index < value.length; index += 1) {
      assertJsonComplexity(value[index], depth + 1, `${path}[${index}]`);
    }
    return;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length > M9_MAX_PACKAGE_JSON_KEYS) {
      fail('MOD_TOO_COMPLEX', `JSON object key count exceeds ${M9_MAX_PACKAGE_JSON_KEYS}`, path);
    }
    for (const key of keys) assertJsonComplexity(value[key], depth + 1, `${path}.${key}`);
  }
}

// ---------------------------------------------------------------------------
// Logical files and hashing (design §6.1)
// ---------------------------------------------------------------------------

interface NormalizedAsset {
  readonly path: string;
  readonly sha256: string;
  readonly bytesBase64: string;
}

function buildLogicalFiles(
  packs: readonly ContentPack[],
  assets: readonly NormalizedAsset[],
  text: readonly M9ModTextEntry[],
): M9ModFile[] {
  const files: M9ModFile[] = [];
  for (let index = 0; index < packs.length; index += 1) {
    files.push({ path: `content/pack-${index + 1}.json`, sha256: sha256Hex(canonicalJson(packs[index]!)) });
  }
  for (const asset of assets) files.push({ path: asset.path, sha256: asset.sha256 });
  files.push({ path: LOGICAL_TEXT_PATH, sha256: sha256Hex(canonicalJson(text)) });
  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return files;
}

// ---------------------------------------------------------------------------
// Definition validation
// ---------------------------------------------------------------------------

interface ResolverContext {
  readonly modId: string;
  readonly definitionsById: ReadonlyMap<string, M9ModResolvableDefinition>;
}

function lookupDefinition(
  context: ResolverContext,
  definitionId: string,
): M9ModResolvableDefinition | undefined {
  return context.definitionsById.get(definitionId);
}

function checkExtensionReference(
  context: ResolverContext,
  definitionId: string,
  expectedKind: 'm9_trait' | 'm9_meter',
  code: 'MOD_PREDICATE_REFERENCE' | 'MOD_EFFECT_REFERENCE',
  path: string,
): void {
  const found = lookupDefinition(context, definitionId);
  if (found !== undefined) {
    if (found.kind !== expectedKind) {
      fail(code, `reference ${definitionId} is not a ${expectedKind}`, path);
    }
    return;
  }
  const namespace = namespaceOf(definitionId);
  if (namespace === context.modId || isFrozenNamespace(namespace)) {
    fail(code, `reference ${definitionId} is not defined`, path);
  }
  fail('MOD_UNRESOLVED_REFERENCE', `cross-mod reference ${definitionId} is outside the closure`, path);
}

function checkFrozenReference(
  context: ResolverContext,
  definitionId: string,
  matches: (definition: M9ModResolvableDefinition) => boolean,
  expected: string,
  path: string,
): void {
  const found = lookupDefinition(context, definitionId);
  if (found === undefined || !matches(found)) {
    fail('MOD_PREDICATE_REFERENCE', `reference ${definitionId} is not a valid ${expected}`, path);
  }
}

function isArtifactDefinition(definition: M9ModResolvableDefinition): boolean {
  return definition.kind === 'm7_blueprint'
    && isPlainObject(definition.data)
    && definition.data.kind === 'artifact';
}

function checkPredicateReferences(
  context: ResolverContext,
  predicate: M9Predicate,
  path: string,
): void {
  switch (predicate.kind) {
    case 'character.hasTrait':
    case 'world.traitCount':
      checkExtensionReference(context, predicate.traitId, 'm9_trait', 'MOD_PREDICATE_REFERENCE', path);
      return;
    case 'character.meter':
      checkExtensionReference(context, predicate.meterId, 'm9_meter', 'MOD_PREDICATE_REFERENCE', path);
      return;
    case 'character.hasBloodline':
      checkFrozenReference(context, predicate.bloodlineId, (def) => def.kind === 'm5_bloodline', 'bloodline', path);
      return;
    case 'character.carriesKnowledge':
      checkFrozenReference(context, predicate.knowledgeId, (def) => def.kind === 'm6_knowledge', 'knowledge', path);
      return;
    case 'character.holdsArtifact':
      if (predicate.artifactId !== undefined) {
        checkFrozenReference(context, predicate.artifactId, isArtifactDefinition, 'artifact', path);
      }
      return;
    case 'character.holdsOffice':
      if (predicate.officeId !== undefined) {
        checkFrozenReference(context, predicate.officeId, (def) => def.kind === 'm3_authority_office', 'office', path);
      }
      return;
    case 'character.inProvince':
      checkFrozenReference(context, predicate.provinceId, (def) => def.kind === 'location', 'province', path);
      return;
    case 'character.living':
    case 'character.controlled':
    case 'character.ageMonths':
    case 'character.skillXp':
    case 'character.hasAwakened':
    case 'world.monthIndex':
    case 'rule.fires':
      return;
  }
}

function checkEffectReferences(context: ResolverContext, effect: M9Effect, path: string): void {
  if (effect.kind === 'meter.add') {
    checkExtensionReference(context, effect.meterId, 'm9_meter', 'MOD_EFFECT_REFERENCE', path);
    return;
  }
  checkExtensionReference(context, effect.traitId, 'm9_trait', 'MOD_EFFECT_REFERENCE', path);
}

function validateRuleData(
  ruleData: unknown,
  context: ResolverContext,
  path: string,
): M9RuleDefinition {
  if (!isPlainObject(ruleData)) fail('MOD_RULE_INVALID', 'rule definition must be an object', path);
  assertAllowedKeys(ruleData, RULE_KEYS, 'MOD_RULE_INVALID', path);
  for (const key of RULE_REQUIRED_KEYS) {
    if (!Object.hasOwn(ruleData, key)) fail('MOD_RULE_INVALID', `missing field ${key}`, `${path}.${key}`);
  }

  // Capabilities: reject unknown values first, then structural invalidity (design §5.4, §8.4).
  const rawCapabilities = ruleData.capabilities;
  if (!Array.isArray(rawCapabilities)) {
    fail('MOD_RULE_INVALID', 'rule capabilities must be an array', `${path}.capabilities`);
  }
  for (const capability of rawCapabilities) {
    if (typeof capability !== 'string') {
      fail('MOD_RULE_INVALID', 'rule capabilities must be strings', `${path}.capabilities`);
    }
    if (!(M9_RULE_CAPABILITIES as readonly string[]).includes(capability)) {
      fail('MOD_CAPABILITY_UNKNOWN', `unknown rule capability ${capability}`, `${path}.capabilities`);
    }
  }
  if (rawCapabilities.length === 0 || rawCapabilities.length > M9_RULE_CAPABILITIES.length
    || new Set(rawCapabilities).size !== rawCapabilities.length) {
    fail('MOD_RULE_INVALID', 'rule capabilities must be 1..4 unique values', `${path}.capabilities`);
  }

  if (!m9TriggerSchema.safeParse(ruleData.trigger).success) {
    fail('MOD_RULE_INVALID', 'rule trigger is invalid', `${path}.trigger`);
  }

  const rawConditions = ruleData.conditions;
  if (!Array.isArray(rawConditions) || rawConditions.length > M9_MAX_CONDITIONS_PER_RULE) {
    fail('MOD_RULE_INVALID', `rule conditions must be an array of at most ${M9_MAX_CONDITIONS_PER_RULE}`, `${path}.conditions`);
  }
  for (let index = 0; index < rawConditions.length; index += 1) {
    if (!m9PredicateSchema.safeParse(rawConditions[index]).success) {
      fail('MOD_PREDICATE_INVALID', 'rule condition is not a valid predicate', `${path}.conditions[${index}]`);
    }
  }

  const rawChoices = ruleData.choices;
  if (!Array.isArray(rawChoices) || rawChoices.length < 1 || rawChoices.length > M9_MAX_CHOICES_PER_RULE) {
    fail('MOD_RULE_INVALID', `rule choices must contain 1..${M9_MAX_CHOICES_PER_RULE} entries`, `${path}.choices`);
  }
  for (let choiceIndex = 0; choiceIndex < rawChoices.length; choiceIndex += 1) {
    const choice: unknown = rawChoices[choiceIndex];
    const choicePath = `${path}.choices[${choiceIndex}]`;
    if (!isPlainObject(choice)) fail('MOD_RULE_INVALID', 'rule choice must be an object', choicePath);
    for (const key of Object.keys(choice)) {
      if (!(CHOICE_KEYS as readonly string[]).includes(key)) {
        fail('MOD_RULE_INVALID', `unexpected choice field ${key}`, `${choicePath}.${key}`);
      }
    }
    if (!Array.isArray(choice.effects) || choice.effects.length > M9_MAX_EFFECTS_PER_CHOICE) {
      fail('MOD_RULE_INVALID', `choice effects must be an array of at most ${M9_MAX_EFFECTS_PER_CHOICE}`, `${choicePath}.effects`);
    }
    for (let effectIndex = 0; effectIndex < choice.effects.length; effectIndex += 1) {
      if (!m9EffectSchema.safeParse(choice.effects[effectIndex]).success) {
        fail('MOD_EFFECT_INVALID', 'choice effect is not a valid effect', `${choicePath}.effects[${effectIndex}]`);
      }
    }
    if (choice.when !== undefined) {
      if (!Array.isArray(choice.when) || choice.when.length > M9_MAX_CHOICE_WHEN) {
        fail('MOD_RULE_INVALID', `choice when must be an array of at most ${M9_MAX_CHOICE_WHEN}`, `${choicePath}.when`);
      }
      for (let whenIndex = 0; whenIndex < choice.when.length; whenIndex += 1) {
        if (!m9PredicateSchema.safeParse(choice.when[whenIndex]).success) {
          fail('MOD_PREDICATE_INVALID', 'choice when predicate is not valid', `${choicePath}.when[${whenIndex}]`);
        }
      }
    }
    if (choice.cost !== undefined) {
      if (!Array.isArray(choice.cost) || choice.cost.length > M9_MAX_COSTS_PER_CHOICE) {
        fail('MOD_RULE_INVALID', `choice cost must be an array of at most ${M9_MAX_COSTS_PER_CHOICE}`, `${choicePath}.cost`);
      }
    }
  }

  const parsedResult = m9RuleDefinitionSchema.safeParse(ruleData);
  if (!parsedResult.success) {
    fail('MOD_RULE_INVALID', 'rule definition failed schema validation', path);
  }
  const rule = parsedResult.data;

  // Capability coverage (design §5.4).
  const capabilities = new Set<M9Capability>(rule.capabilities);
  const needsReadFrozen = rule.conditions.length > 0
    || rule.choices.some((choice) => (choice.when?.length ?? 0) > 0);
  const needsTraits = rule.choices.some((choice) => choice.effects.some(
    (effect) => effect.kind === 'trait.add' || effect.kind === 'trait.remove',
  ));
  const needsMeters = rule.choices.some((choice) => choice.effects.some((effect) => effect.kind === 'meter.add'));
  if (needsReadFrozen && !capabilities.has('read:frozen')) {
    fail('MOD_CAPABILITY_MISSING', 'rule reads frozen state without read:frozen', path);
  }
  if (needsTraits && !capabilities.has('write:traits')) {
    fail('MOD_CAPABILITY_MISSING', 'rule writes traits without write:traits', path);
  }
  if (needsMeters && !capabilities.has('write:meters')) {
    fail('MOD_CAPABILITY_MISSING', 'rule writes meters without write:meters', path);
  }
  if (!capabilities.has('emit:events')) {
    fail('MOD_CAPABILITY_MISSING', 'rule must declare emit:events', path);
  }

  // Reference resolution (design §5.3–§5.4, §6.1).
  for (let index = 0; index < rule.conditions.length; index += 1) {
    checkPredicateReferences(context, rule.conditions[index]!, `${path}.conditions[${index}]`);
  }
  if (rule.needMeterId !== undefined) {
    checkExtensionReference(context, rule.needMeterId, 'm9_meter', 'MOD_PREDICATE_REFERENCE', `${path}.needMeterId`);
  }
  for (let choiceIndex = 0; choiceIndex < rule.choices.length; choiceIndex += 1) {
    const choice = rule.choices[choiceIndex]!;
    const choicePath = `${path}.choices[${choiceIndex}]`;
    if (choice.when !== undefined) {
      for (let whenIndex = 0; whenIndex < choice.when.length; whenIndex += 1) {
        checkPredicateReferences(context, choice.when[whenIndex]!, `${choicePath}.when[${whenIndex}]`);
      }
    }
    if (choice.cost !== undefined) {
      for (let costIndex = 0; costIndex < choice.cost.length; costIndex += 1) {
        const cost = choice.cost[costIndex]!;
        checkExtensionReference(context, cost.meterId, 'm9_meter', 'MOD_EFFECT_REFERENCE', `${choicePath}.cost[${costIndex}]`);
      }
    }
    for (let effectIndex = 0; effectIndex < choice.effects.length; effectIndex += 1) {
      checkEffectReferences(context, choice.effects[effectIndex]!, `${choicePath}.effects[${effectIndex}]`);
    }
  }
  return rule;
}

// ---------------------------------------------------------------------------
// Internal validation pipeline
// ---------------------------------------------------------------------------

interface DefinitionEntry {
  readonly id: string;
  readonly kind: M9ModDefinitionKind;
  readonly path: string;
  readonly data: unknown;
  labelKey?: string;
  descriptionKey?: string;
  scenario?: M9ScenarioDefinition;
}

function validateInternal(
  bytes: Uint8Array,
  options: M9ModValidationOptions,
): M9ValidatedModPackage {
  // 1. Pre-parse size guard.
  if (bytes.byteLength > M9_MAX_PACKAGE_FILE_BYTES) {
    fail('MOD_TOO_LARGE', `package exceeds ${M9_MAX_PACKAGE_FILE_BYTES} bytes`, 'package');
  }

  // 2. UTF-8 / JSON / top-level shape guard.
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return fail('MOD_INVALID_JSON', 'package bytes are not valid UTF-8 JSON', 'package');
  }
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return fail('MOD_INVALID_JSON', 'package is not valid JSON', 'package');
  }
  if (!isPlainObject(root)) {
    return fail('MOD_INVALID_JSON', 'package root must be a JSON object', 'package');
  }

  // 3. Complexity guard before schema validation.
  assertJsonComplexity(root);

  // 4. Format guard.
  if (root.format !== M9_PACKAGE_FORMAT || root.formatVersion !== M9_PACKAGE_FORMAT_VERSION) {
    fail('MOD_UNSUPPORTED_FORMAT', `expected format ${M9_PACKAGE_FORMAT} v${M9_PACKAGE_FORMAT_VERSION}`, 'package');
  }
  for (const key of Object.keys(root)) {
    if (!(TOP_LEVEL_KEYS as readonly string[]).includes(key)) {
      fail('MOD_MANIFEST_INVALID', `unexpected package field ${key}`, `package.${key}`);
    }
  }
  if (!Object.hasOwn(root, 'manifest') || !Object.hasOwn(root, 'content')) {
    fail('MOD_MANIFEST_INVALID', 'package requires manifest and content', 'package');
  }

  // 5. Manifest validation.
  const rawManifest = root.manifest;
  if (!isPlainObject(rawManifest)) fail('MOD_MANIFEST_INVALID', 'manifest must be an object', 'manifest');
  assertExactKeys(rawManifest, MANIFEST_KEYS, 'MOD_MANIFEST_INVALID', 'manifest');

  const { id, version, nameKey, descriptionKey, mode, compatibleEngineRange } = rawManifest;
  if (typeof id !== 'string') fail('MOD_MANIFEST_INVALID', 'manifest.id must be a string', 'manifest.id');
  if (!M9_MOD_ID_PATTERN.test(id)) fail('MOD_ID_INVALID', `invalid mod id ${id}`, 'manifest.id');
  if (isFrozenNamespace(id)) fail('MOD_DEFINITION_CONFLICT', `mod id ${id} collides with a frozen namespace`, 'manifest.id');
  const modId = id;

  if (typeof version !== 'string') fail('MOD_MANIFEST_INVALID', 'manifest.version must be a string', 'manifest.version');
  if (parseVersion(version) === null) fail('MOD_VERSION_INVALID', `invalid mod version ${version}`, 'manifest.version');
  const modVersion = version;

  for (const [field, value] of [['nameKey', nameKey], ['descriptionKey', descriptionKey]] as const) {
    if (typeof value !== 'string' || value.length === 0 || value.length > M9_MAX_LABEL_KEY_LENGTH) {
      fail('MOD_MANIFEST_INVALID', `${field} must be 1..${M9_MAX_LABEL_KEY_LENGTH} chars`, `manifest.${field}`);
    }
  }
  if (typeof mode !== 'string' || !M9_MOD_MODES.includes(mode as M9ModMode)) {
    fail('MOD_MANIFEST_INVALID', 'manifest.mode is not a supported mode', 'manifest.mode');
  }
  const modMode = mode as M9ModMode;

  if (typeof compatibleEngineRange !== 'string') {
    fail('MOD_MANIFEST_INVALID', 'manifest.compatibleEngineRange must be a string', 'manifest.compatibleEngineRange');
  }
  const engineRange = parseVersionRange(compatibleEngineRange);
  if (engineRange === null) {
    fail('MOD_RANGE_INVALID', `invalid engine range ${compatibleEngineRange}`, 'manifest.compatibleEngineRange');
  }
  const engineVersion = parseVersion(M9_ENGINE_VERSION);
  if (engineVersion === null || !versionInRange(engineVersion, engineRange)) {
    fail('MOD_INCOMPATIBLE_ENGINE', `engine ${M9_ENGINE_VERSION} is not in ${compatibleEngineRange}`, 'manifest.compatibleEngineRange');
  }

  const rawDependencies = rawManifest.dependencies;
  if (!Array.isArray(rawDependencies)) {
    fail('MOD_MANIFEST_INVALID', 'manifest.dependencies must be an array', 'manifest.dependencies');
  }
  if (rawDependencies.length > M9_MAX_PACKAGE_DEPENDENCIES) {
    fail('MOD_LIMIT', `manifest.dependencies exceeds ${M9_MAX_PACKAGE_DEPENDENCIES}`, 'manifest.dependencies');
  }
  const dependencies: M9ModDependency[] = [];
  const dependencyIds = new Set<string>();
  for (let index = 0; index < rawDependencies.length; index += 1) {
    const entry: unknown = rawDependencies[index];
    const path = `manifest.dependencies[${index}]`;
    if (!isPlainObject(entry)) fail('MOD_MANIFEST_INVALID', 'dependency must be an object', path);
    assertExactKeys(entry, ['id', 'versionRange'], 'MOD_MANIFEST_INVALID', path);
    const dependencyId = entry.id;
    const versionRange = entry.versionRange;
    if (typeof dependencyId !== 'string' || typeof versionRange !== 'string') {
      fail('MOD_MANIFEST_INVALID', 'dependency fields must be strings', path);
    }
    if (!M9_MOD_ID_PATTERN.test(dependencyId)) fail('MOD_ID_INVALID', `invalid dependency id ${dependencyId}`, `${path}.id`);
    if (parseVersionRange(versionRange) === null) fail('MOD_RANGE_INVALID', `invalid dependency range ${versionRange}`, `${path}.versionRange`);
    if (dependencyIds.has(dependencyId)) fail('MOD_MANIFEST_INVALID', `duplicate dependency ${dependencyId}`, `${path}.id`);
    dependencyIds.add(dependencyId);
    if (dependencyId === modId) fail('MOD_DEPENDENCY_CYCLE', 'mod cannot depend on itself', `${path}.id`);
    dependencies.push({ id: dependencyId, versionRange });
  }

  const rawConflicts = rawManifest.conflicts;
  if (!isStringArray(rawConflicts)) fail('MOD_MANIFEST_INVALID', 'manifest.conflicts must be a string array', 'manifest.conflicts');
  if (rawConflicts.length > M9_MAX_PACKAGE_CONFLICTS) {
    fail('MOD_LIMIT', `manifest.conflicts exceeds ${M9_MAX_PACKAGE_CONFLICTS}`, 'manifest.conflicts');
  }
  const conflicts: string[] = [];
  const conflictIds = new Set<string>();
  for (let index = 0; index < rawConflicts.length; index += 1) {
    const conflict = rawConflicts[index]!;
    if (!M9_MOD_ID_PATTERN.test(conflict)) fail('MOD_ID_INVALID', `invalid conflict id ${conflict}`, `manifest.conflicts[${index}]`);
    if (conflictIds.has(conflict)) fail('MOD_MANIFEST_INVALID', `duplicate conflict ${conflict}`, `manifest.conflicts[${index}]`);
    conflictIds.add(conflict);
    conflicts.push(conflict);
  }

  const rawContentPackIds = rawManifest.contentPackIds;
  if (!isStringArray(rawContentPackIds) || rawContentPackIds.length === 0) {
    fail('MOD_MANIFEST_INVALID', 'manifest.contentPackIds must be a non-empty string array', 'manifest.contentPackIds');
  }
  if (rawContentPackIds.length > M9_MAX_PACKAGE_PACKS) {
    fail('MOD_LIMIT', `manifest.contentPackIds exceeds ${M9_MAX_PACKAGE_PACKS}`, 'manifest.contentPackIds');
  }
  for (let index = 0; index < rawContentPackIds.length; index += 1) {
    const packId = rawContentPackIds[index]!;
    if (!M9_MOD_ID_PATTERN.test(packId)) fail('MOD_ID_INVALID', `invalid content pack id ${packId}`, `manifest.contentPackIds[${index}]`);
    if (index > 0 && rawContentPackIds[index - 1]! >= packId) {
      fail('MOD_PACK_ID_MISMATCH', 'manifest.contentPackIds must be sorted and unique', 'manifest.contentPackIds');
    }
    if (packId !== modId) {
      fail('MOD_PACK_ID_MISMATCH', `content pack id ${packId} must equal manifest id ${modId}`, `manifest.contentPackIds[${index}]`);
    }
  }
  const contentPackIds = [...rawContentPackIds];

  const rawCapabilities = rawManifest.capabilities;
  if (!isStringArray(rawCapabilities)) {
    fail('MOD_MANIFEST_INVALID', 'manifest.capabilities must be a string array', 'manifest.capabilities');
  }
  const capabilitySet = new Set<string>();
  for (let index = 0; index < rawCapabilities.length; index += 1) {
    const capability = rawCapabilities[index]!;
    if (!(M9_MOD_CAPABILITIES as readonly string[]).includes(capability)) {
      fail('MOD_MANIFEST_INVALID', `unknown manifest capability ${capability}`, `manifest.capabilities[${index}]`);
    }
    if (capabilitySet.has(capability)) {
      fail('MOD_MANIFEST_INVALID', `duplicate manifest capability ${capability}`, `manifest.capabilities[${index}]`);
    }
    capabilitySet.add(capability);
  }
  const capabilities = [...rawCapabilities] as M9ModCapability[];

  const rawOverrides = rawManifest.overrides;
  if (!Array.isArray(rawOverrides)) fail('MOD_MANIFEST_INVALID', 'manifest.overrides must be an array', 'manifest.overrides');
  if (rawOverrides.length > M9_MAX_PACKAGE_OVERRIDES) {
    fail('MOD_LIMIT', `manifest.overrides exceeds ${M9_MAX_PACKAGE_OVERRIDES}`, 'manifest.overrides');
  }
  const overrides: M9ModOverride[] = [];
  for (let index = 0; index < rawOverrides.length; index += 1) {
    const entry: unknown = rawOverrides[index];
    const path = `manifest.overrides[${index}]`;
    if (!isPlainObject(entry)) fail('MOD_MANIFEST_INVALID', 'override must be an object', path);
    assertExactKeys(entry, ['target', 'with'], 'MOD_MANIFEST_INVALID', path);
    if (typeof entry.target !== 'string' || typeof entry.with !== 'string') {
      fail('MOD_MANIFEST_INVALID', 'override fields must be strings', path);
    }
    overrides.push({ target: entry.target, with: entry.with });
  }

  const rawFiles = rawManifest.files;
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    fail('MOD_MANIFEST_INVALID', 'manifest.files must be a non-empty array', 'manifest.files');
  }
  if (rawFiles.length > M9_MAX_PACKAGE_FILES) {
    fail('MOD_LIMIT', `manifest.files exceeds ${M9_MAX_PACKAGE_FILES}`, 'manifest.files');
  }
  const files: M9ModFile[] = [];
  for (let index = 0; index < rawFiles.length; index += 1) {
    const entry: unknown = rawFiles[index];
    const path = `manifest.files[${index}]`;
    if (!isPlainObject(entry)) fail('MOD_MANIFEST_INVALID', 'file entry must be an object', path);
    assertExactKeys(entry, ['path', 'sha256'], 'MOD_MANIFEST_INVALID', path);
    if (typeof entry.path !== 'string' || typeof entry.sha256 !== 'string') {
      fail('MOD_MANIFEST_INVALID', 'file fields must be strings', path);
    }
    if (entry.path !== LOGICAL_TEXT_PATH && !M9_MOD_FILE_PATH_PATTERN.test(entry.path)) {
      fail('MOD_MANIFEST_INVALID', `file path ${entry.path} does not match the package file pattern`, `${path}.path`);
    }
    if (!SHA256_HEX_PATTERN.test(entry.sha256)) {
      fail('MOD_MANIFEST_INVALID', `file sha256 ${entry.sha256} is not lowercase 64 hex`, `${path}.sha256`);
    }
    files.push({ path: entry.path, sha256: entry.sha256 });
  }

  // 6. Content packs and definitions.
  const rawContent = root.content;
  if (!isPlainObject(rawContent)) fail('MOD_MANIFEST_INVALID', 'content must be an object', 'content');
  assertExactKeys(rawContent, ['packs'], 'MOD_MANIFEST_INVALID', 'content');
  const rawPacks = rawContent.packs;
  if (!Array.isArray(rawPacks) || rawPacks.length === 0) {
    fail('MOD_MANIFEST_INVALID', 'content.packs must be a non-empty array', 'content.packs');
  }
  if (rawPacks.length > M9_MAX_PACKAGE_PACKS) {
    fail('MOD_LIMIT', `content.packs exceeds ${M9_MAX_PACKAGE_PACKS}`, 'content.packs');
  }

  const packs: ContentPack[] = [];
  const definitions: DefinitionEntry[] = [];
  const definitionIds = new Set<string>();
  let definitionCount = 0;
  for (let packIndex = 0; packIndex < rawPacks.length; packIndex += 1) {
    const rawPack: unknown = rawPacks[packIndex];
    const packPath = `content.packs[${packIndex}]`;
    if (!isPlainObject(rawPack)) fail('MOD_MANIFEST_INVALID', 'content pack must be an object', packPath);
    assertExactKeys(rawPack, PACK_KEYS, 'MOD_MANIFEST_INVALID', packPath);
    const rawPackId = rawPack.id;
    const rawPackVersion = rawPack.version;
    const rawDefinitions = rawPack.definitions;
    if (typeof rawPackId !== 'string' || typeof rawPackVersion !== 'string') {
      fail('MOD_MANIFEST_INVALID', 'pack id and version must be strings', packPath);
    }
    if (!Array.isArray(rawDefinitions)) {
      fail('MOD_MANIFEST_INVALID', 'pack definitions must be an array', `${packPath}.definitions`);
    }
    if (!M9_MOD_ID_PATTERN.test(rawPackId)) fail('MOD_ID_INVALID', `invalid pack id ${rawPackId}`, `${packPath}.id`);
    if (rawPackId !== modId) {
      fail('MOD_PACK_ID_MISMATCH', `pack id ${rawPackId} must equal manifest id ${modId}`, `${packPath}.id`);
    }
    if (parseVersion(rawPackVersion) === null) fail('MOD_VERSION_INVALID', `invalid pack version ${rawPackVersion}`, `${packPath}.version`);
    if (rawPackVersion !== modVersion) {
      fail('MOD_MANIFEST_INVALID', `pack version ${rawPackVersion} must equal manifest version ${modVersion}`, `${packPath}.version`);
    }
    definitionCount += rawDefinitions.length;
    if (definitionCount > M9_MAX_PACKAGE_DEFINITIONS) {
      fail('MOD_LIMIT', `package definitions exceed ${M9_MAX_PACKAGE_DEFINITIONS}`, `${packPath}.definitions`);
    }
    // Validate definition shells first so contentType limits and ids are checked before DSL bodies.
    const packDefinitions: ContentPack['definitions'][number][] = [];
    for (let definitionIndex = 0; definitionIndex < rawDefinitions.length; definitionIndex += 1) {
      const rawDefinition: unknown = rawDefinitions[definitionIndex];
      const defPath = `${packPath}.definitions[${definitionIndex}]`;
      if (!isPlainObject(rawDefinition)) fail('MOD_MANIFEST_INVALID', 'definition must be an object', defPath);
      assertExactKeys(rawDefinition, DEFINITION_KEYS, 'MOD_MANIFEST_INVALID', defPath);
      const rawId = rawDefinition.id;
      const rawKind = rawDefinition.kind;
      const rawVersion = rawDefinition.version;
      if (typeof rawId !== 'string' || typeof rawVersion !== 'string') {
        fail('MOD_MANIFEST_INVALID', 'definition id and version must be strings', defPath);
      }
      if (!M9_DEFINITION_ID_PATTERN.test(rawId)) fail('MOD_ID_INVALID', `invalid definition id ${rawId}`, `${defPath}.id`);
      if (namespaceOf(rawId) !== modId) {
        fail('MOD_DEFINITION_CONFLICT', `definition ${rawId} is outside the ${modId} namespace`, `${defPath}.id`);
      }
      if (typeof rawKind !== 'string') fail('MOD_MANIFEST_INVALID', 'definition kind must be a string', `${defPath}.kind`);
      if (!(M9_MOD_DEFINITION_KINDS as readonly string[]).includes(rawKind)) {
        fail('MOD_DEFINITION_KIND_UNKNOWN', `unknown definition kind ${rawKind}`, `${defPath}.kind`);
      }
      if (rawVersion.length === 0) {
        fail('MOD_MANIFEST_INVALID', 'definition version must be non-empty', `${defPath}.version`);
      }
      if (definitionIds.has(rawId)) {
        fail('MOD_DEFINITION_CONFLICT', `duplicate definition id ${rawId}`, `${defPath}.id`);
      }
      definitionIds.add(rawId);
      packDefinitions.push({
        id: rawId,
        kind: rawKind,
        version: rawVersion,
        data: rawDefinition.data as ContentPack['definitions'][number]['data'],
      });
      definitions.push({
        id: rawId,
        kind: rawKind as M9ModDefinitionKind,
        path: defPath,
        data: rawDefinition.data,
      });
    }
    packs.push({ id: rawPackId, version: rawPackVersion, definitions: packDefinitions });
  }

  // Count extension kinds against their §3.2 definition caps.
  const kindCounts = new Map<M9ModDefinitionKind, number>();
  for (const definition of definitions) {
    kindCounts.set(definition.kind, (kindCounts.get(definition.kind) ?? 0) + 1);
  }
  if ((kindCounts.get('m9_rule') ?? 0) > M9_MAX_RULES_ACTIVE) {
    fail('MOD_LIMIT', `m9_rule definitions exceed ${M9_MAX_RULES_ACTIVE}`, 'content.packs');
  }
  if ((kindCounts.get('m9_trait') ?? 0) > M9_MAX_TRAITS_DEFINED) {
    fail('MOD_LIMIT', `m9_trait definitions exceed ${M9_MAX_TRAITS_DEFINED}`, 'content.packs');
  }
  if ((kindCounts.get('m9_meter') ?? 0) > M9_MAX_METERS_DEFINED) {
    fail('MOD_LIMIT', `m9_meter definitions exceed ${M9_MAX_METERS_DEFINED}`, 'content.packs');
  }

  // Build lookup map for reference resolution (own definitions + external resolvable definitions).
  const definitionsById = new Map<string, M9ModResolvableDefinition>();
  for (const definition of definitions) {
    definitionsById.set(definition.id, { id: definition.id, kind: definition.kind });
  }
  for (const external of options.resolvableDefinitions ?? []) {
    if (!definitionsById.has(external.id)) definitionsById.set(external.id, external);
  }
  const resolverContext: ResolverContext = { modId, definitionsById };

  // Validate definition bodies and collect text keys.
  for (const definition of definitions) {
    const data = definition.data;
    if (definition.kind === 'm9_trait') {
      const parsed = m9TraitDefinitionSchema.safeParse(data);
      if (!parsed.success) fail('MOD_MANIFEST_INVALID', `trait ${definition.id} data is invalid`, `${definition.path}.data`);
      definition.labelKey = parsed.data.labelKey;
      definition.descriptionKey = parsed.data.descriptionKey;
    } else if (definition.kind === 'm9_meter') {
      const parsed = m9MeterDefinitionSchema.safeParse(data);
      if (!parsed.success) fail('MOD_MANIFEST_INVALID', `meter ${definition.id} data is invalid`, `${definition.path}.data`);
      definition.labelKey = parsed.data.labelKey;
      definition.descriptionKey = parsed.data.descriptionKey;
    } else if (definition.kind === 'm9_scenario') {
      const parsed = m9ScenarioDefinitionSchema.safeParse(data);
      if (!parsed.success) fail('MOD_SCENARIO_INVALID', `scenario ${definition.id} data is invalid`, `${definition.path}.data`);
      definition.labelKey = parsed.data.labelKey;
      definition.descriptionKey = parsed.data.descriptionKey;
      definition.scenario = parsed.data;
    } else {
      // m9_rule: collect label keys before DSL validation so text key resolution is uniform.
      if (isPlainObject(data)) {
        if (typeof data.labelKey === 'string') definition.labelKey = data.labelKey;
        if (typeof data.descriptionKey === 'string') definition.descriptionKey = data.descriptionKey;
      }
      validateRuleData(data, resolverContext, `${definition.path}.data`);
    }
  }

  // Capability declarations must cover every used definition kind (design §8.4).
  const kindCapability: Readonly<Record<M9ModDefinitionKind, M9ModCapability>> = {
    m9_rule: 'rules', m9_trait: 'traits', m9_meter: 'meters', m9_scenario: 'scenarios',
  };
  for (const [kind, count] of kindCounts) {
    if (count > 0 && !capabilitySet.has(kindCapability[kind])) {
      fail('MOD_DEFINITION_KIND_UNKNOWN', `capability ${kindCapability[kind]} is required for ${kind} definitions`, 'manifest.capabilities');
    }
  }

  // Scenario mode/semantic rules.
  const scenarios = definitions.filter((entry) => entry.scenario !== undefined);
  if (modMode === 'total-conversion' && scenarios.length === 0) {
    fail('MOD_MANIFEST_INVALID', 'total-conversion packages require at least one m9_scenario', 'content.packs');
  }
  for (const scenarioEntry of scenarios) {
    const scenario = scenarioEntry.scenario!;
    const expectedRules = modMode === 'total-conversion' ? 'exclude' : 'include';
    if (scenario.baseRules !== expectedRules) {
      fail('MOD_SCENARIO_INVALID', `scenario ${scenarioEntry.id} baseRules must be ${expectedRules} for mode ${modMode}`, `${scenarioEntry.path}.data.baseRules`);
    }
    if (!scenario.modIds.includes(modId)) {
      fail('MOD_SCENARIO_INVALID', `scenario ${scenarioEntry.id} modIds must include ${modId}`, `${scenarioEntry.path}.data.modIds`);
    }
  }

  // 7. Assets.
  const rawAssets = root.assets;
  const normalizedAssets: NormalizedAsset[] = [];
  const assetPaths = new Set<string>();
  if (rawAssets !== undefined) {
    if (!Array.isArray(rawAssets)) fail('MOD_MANIFEST_INVALID', 'assets must be an array', 'assets');
    if (rawAssets.length > M9_MAX_PACKAGE_ASSETS) {
      fail('MOD_LIMIT', `assets exceed ${M9_MAX_PACKAGE_ASSETS}`, 'assets');
    }
    let totalAssetBytes = 0;
    for (let index = 0; index < rawAssets.length; index += 1) {
      const entry: unknown = rawAssets[index];
      const path = `assets[${index}]`;
      if (!isPlainObject(entry)) fail('MOD_ASSET_INVALID', 'asset must be an object', path);
      assertExactKeys(entry, ASSET_KEYS, 'MOD_ASSET_INVALID', path);
      if (typeof entry.path !== 'string' || typeof entry.sha256 !== 'string' || typeof entry.bytesBase64 !== 'string') {
        fail('MOD_ASSET_INVALID', 'asset fields must be strings', path);
      }
      if (!entry.path.endsWith('.png')) fail('MOD_ASSET_TYPE', `asset ${entry.path} is not a PNG`, `${path}.path`);
      if (!M9_MOD_ASSET_PATH_PATTERN.test(entry.path)) {
        fail('MOD_ASSET_INVALID', `asset path ${entry.path} does not match the asset pattern`, `${path}.path`);
      }
      if (assetPaths.has(entry.path)) fail('MOD_ASSET_INVALID', `duplicate asset path ${entry.path}`, `${path}.path`);
      if (!SHA256_HEX_PATTERN.test(entry.sha256)) fail('MOD_ASSET_INVALID', `asset sha256 ${entry.sha256} is not lowercase 64 hex`, `${path}.sha256`);
      const decoded = decodeBase64Strict(entry.bytesBase64);
      if (decoded === null) fail('MOD_ASSET_INVALID', 'asset bytesBase64 is not canonical base64', `${path}.bytesBase64`);
      if (decoded.length === 0) fail('MOD_ASSET_INVALID', 'asset is empty', `${path}.bytesBase64`);
      if (decoded.length > M9_MAX_PACKAGE_ASSET_BYTES) {
        fail('MOD_ASSET_TOO_LARGE', `asset exceeds ${M9_MAX_PACKAGE_ASSET_BYTES} bytes`, `${path}.bytesBase64`);
      }
      totalAssetBytes += decoded.length;
      if (totalAssetBytes > M9_MAX_PACKAGE_ASSETS_TOTAL_BYTES) {
        fail('MOD_ASSET_LIMIT', `assets exceed ${M9_MAX_PACKAGE_ASSETS_TOTAL_BYTES} total bytes`, `${path}.bytesBase64`);
      }
      if (decoded.length < 24) fail('MOD_ASSET_INVALID', 'asset is too short to be a PNG with IHDR', `${path}.bytesBase64`);
      for (let magicIndex = 0; magicIndex < M9_MOD_PNG_MAGIC.length; magicIndex += 1) {
        if (decoded[magicIndex] !== M9_MOD_PNG_MAGIC[magicIndex]) {
          fail('MOD_ASSET_INVALID', 'asset PNG magic is invalid', `${path}.bytesBase64`);
        }
      }
      const ihdrLength = readUint32BE(decoded, 8);
      const ihdrType = String.fromCharCode(decoded[12]!, decoded[13]!, decoded[14]!, decoded[15]!);
      if (ihdrLength !== 13 || ihdrType !== 'IHDR') {
        fail('MOD_ASSET_INVALID', 'asset PNG IHDR chunk is invalid', `${path}.bytesBase64`);
      }
      const width = readUint32BE(decoded, 16);
      const height = readUint32BE(decoded, 20);
      if (width < 1 || width > M9_MAX_PACKAGE_ASSET_DIMENSION
        || height < 1 || height > M9_MAX_PACKAGE_ASSET_DIMENSION) {
        fail('MOD_ASSET_DIMENSION', `asset PNG dimensions ${width}x${height} exceed ${M9_MAX_PACKAGE_ASSET_DIMENSION}`, `${path}.bytesBase64`);
      }
      const actualSha = sha256BytesHex(decoded);
      if (actualSha !== entry.sha256) {
        fail('MOD_HASH_MISMATCH', `asset ${entry.path} sha256 does not match its bytes`, `${path}.sha256`);
      }
      assetPaths.add(entry.path);
      normalizedAssets.push({ path: entry.path, sha256: actualSha, bytesBase64: encodeBase64(decoded) });
    }
  }

  // Scenario iconPath must reference a packaged asset.
  for (const scenarioEntry of scenarios) {
    const iconPath = scenarioEntry.scenario!.iconPath;
    if (iconPath !== undefined && !assetPaths.has(iconPath)) {
      fail('MOD_ASSET_MISSING', `scenario ${scenarioEntry.id} iconPath ${iconPath} is not a packaged asset`, `${scenarioEntry.path}.data.iconPath`);
    }
  }

  // 8. Text entries and sanitization.
  const rawText = root.text;
  const normalizedText: M9ModTextEntry[] = [];
  const textKeys = new Set<string>();
  let sanitizedCount = 0;
  if (rawText !== undefined) {
    if (!Array.isArray(rawText)) fail('MOD_MANIFEST_INVALID', 'text must be an array', 'text');
    if (rawText.length > M9_MAX_PACKAGE_TEXT_ENTRIES) {
      fail('MOD_LIMIT', `text entries exceed ${M9_MAX_PACKAGE_TEXT_ENTRIES}`, 'text');
    }
    for (let index = 0; index < rawText.length; index += 1) {
      const entry: unknown = rawText[index];
      const path = `text[${index}]`;
      if (!isPlainObject(entry)) fail('MOD_TEXT_INVALID', 'text entry must be an object', path);
      assertExactKeys(entry, TEXT_KEYS, 'MOD_TEXT_INVALID', path);
      if (entry.locale !== 'zh-CN') fail('MOD_TEXT_INVALID', `unsupported text locale ${String(entry.locale)}`, `${path}.locale`);
      if (typeof entry.key !== 'string' || !M9_MOD_TEXT_KEY_PATTERN.test(entry.key)) {
        fail('MOD_TEXT_INVALID', `invalid text key ${String(entry.key)}`, `${path}.key`);
      }
      if (typeof entry.value !== 'string') fail('MOD_TEXT_INVALID', 'text value must be a string', `${path}.value`);
      if (textKeys.has(entry.key)) fail('MOD_TEXT_INVALID', `duplicate text key ${entry.key}`, `${path}.key`);
      const sanitized = sanitizeM9ModText(entry.value);
      if (sanitized.codePointLength > M9_MAX_PACKAGE_TEXT_VALUE_CHARS) {
        fail('MOD_TEXT_TOO_LONG', `text value exceeds ${M9_MAX_PACKAGE_TEXT_VALUE_CHARS} code points`, `${path}.value`);
      }
      if (sanitized.value.length === 0) fail('MOD_TEXT_INVALID', 'text value is empty after sanitization', `${path}.value`);
      if (sanitized.sanitized) sanitizedCount += 1;
      textKeys.add(entry.key);
      normalizedText.push({ locale: 'zh-CN', key: entry.key, value: sanitized.value });
    }
  }

  // 9. Localization key resolution.
  const availableKeys = new Set<string>(textKeys);
  for (const key of options.localizationKeys ?? []) availableKeys.add(key);
  for (const [field, key] of [['nameKey', nameKey], ['descriptionKey', descriptionKey]] as const) {
    if (!availableKeys.has(key as string)) {
      fail('MOD_TEXT_KEY_MISSING', `manifest.${field} ${String(key)} does not resolve`, `manifest.${field}`);
    }
  }
  for (const definition of definitions) {
    if (definition.labelKey !== undefined && !availableKeys.has(definition.labelKey)) {
      fail('MOD_TEXT_KEY_MISSING', `definition ${definition.id} labelKey ${definition.labelKey} does not resolve`, `${definition.path}.data.labelKey`);
    }
    if (definition.descriptionKey !== undefined && !availableKeys.has(definition.descriptionKey)) {
      fail('MOD_TEXT_KEY_MISSING', `definition ${definition.id} descriptionKey ${definition.descriptionKey} does not resolve`, `${definition.path}.data.descriptionKey`);
    }
  }

  // 10. Overrides (design §6.1, §8.4).
  const overrideTargets = new Set<string>();
  for (let index = 0; index < overrides.length; index += 1) {
    const override = overrides[index]!;
    const path = `manifest.overrides[${index}]`;
    if (overrideTargets.has(override.target)) {
      fail('MOD_OVERRIDE_CONFLICT', `duplicate override target ${override.target}`, `${path}.target`);
    }
    overrideTargets.add(override.target);
    if (!M9_DEFINITION_ID_PATTERN.test(override.target)) {
      fail('MOD_OVERRIDE_FORBIDDEN', `override target ${override.target} is not a namespaced extension id`, `${path}.target`);
    }
    const targetNamespace = namespaceOf(override.target);
    if (isFrozenNamespace(targetNamespace) || targetNamespace === modId) {
      fail('MOD_OVERRIDE_FORBIDDEN', `override target ${override.target} is not owned by another mod`, `${path}.target`);
    }
    const ownDefinition = definitions.find((entry) => entry.id === override.with);
    if (ownDefinition === undefined) {
      fail('MOD_MANIFEST_INVALID', `override with ${override.with} is not defined in this package`, `${path}.with`);
    }
    const targetDefinition = lookupDefinition(resolverContext, override.target);
    if (targetDefinition === undefined) {
      fail('MOD_OVERRIDE_TARGET_MISSING', `override target ${override.target} is not in the closure`, `${path}.target`);
    }
    if (!(M9_MOD_DEFINITION_KINDS as readonly string[]).includes(targetDefinition.kind)) {
      fail('MOD_OVERRIDE_FORBIDDEN', `override target ${override.target} kind ${targetDefinition.kind} is not an extension kind`, `${path}.target`);
    }
    if (targetDefinition.kind !== ownDefinition.kind) {
      fail('MOD_MANIFEST_INVALID', `override with ${override.with} kind ${ownDefinition.kind} does not match target kind ${targetDefinition.kind}`, `${path}.with`);
    }
  }

  // 11. Files manifest must equal the exact logical file set (sorted, hashes from canonical JSON).
  const packHashes = packs.map((pack) => sha256Hex(canonicalJson(pack)));
  const textHash = sha256Hex(canonicalJson(normalizedText));
  const logicalFiles = buildLogicalFiles(packs, normalizedAssets, normalizedText);
  const logicalByPath = new Map(logicalFiles.map((file) => [file.path, file.sha256] as const));
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]!;
    if (index > 0 && files[index - 1]!.path >= file.path) {
      fail('MOD_FILES_MISMATCH', 'manifest.files must be sorted and unique by path', `manifest.files[${index}]`);
    }
    if (!logicalByPath.has(file.path)) {
      fail('MOD_FILES_MISMATCH', `manifest.files lists unknown logical file ${file.path}`, `manifest.files[${index}]`);
    }
  }
  if (files.length !== logicalFiles.length) {
    fail('MOD_FILES_MISMATCH', 'manifest.files does not match the logical file set', 'manifest.files');
  }
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]!;
    if (logicalByPath.get(file.path) !== file.sha256) {
      fail('MOD_HASH_MISMATCH', `manifest file ${file.path} sha256 does not match`, `manifest.files[${index}].sha256`);
    }
  }

  // 12. Normalized package and packageHash.
  const normalizedManifest: M9ModManifest = {
    id: modId,
    version: modVersion,
    nameKey: nameKey as string,
    descriptionKey: descriptionKey as string,
    mode: modMode,
    compatibleEngineRange,
    dependencies,
    conflicts,
    contentPackIds,
    capabilities,
    overrides,
    files,
  };
  const normalizedPackage: M9ModPackage = {
    format: M9_PACKAGE_FORMAT,
    formatVersion: M9_PACKAGE_FORMAT_VERSION,
    manifest: normalizedManifest,
    content: { packs },
    assets: normalizedAssets,
    text: normalizedText,
  };
  const packageHash = sha256Hex(canonicalJson({
    format: normalizedPackage.format,
    formatVersion: normalizedPackage.formatVersion,
    manifest: normalizedPackage.manifest,
    content: normalizedPackage.content,
    assets: normalizedPackage.assets,
    text: normalizedPackage.text,
  }));
  return {
    package: normalizedPackage,
    manifest: normalizedManifest,
    packageHash,
    packHashes,
    textHash,
    sanitizedCount,
  };
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 24) >>> 0)
    + (bytes[offset + 1]! << 16)
    + (bytes[offset + 2]! << 8)
    + bytes[offset + 3]!;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Validates package bytes and returns the normalized package plus its canonical hashes. */
export function validateM9ModPackage(
  bytes: Uint8Array,
  options: M9ModValidationOptions = {},
): M9ValidatedModPackage {
  return validateInternal(bytes, options);
}

/** Parses, validates and normalizes package bytes; throws M9ModError with a closed MOD_* code. */
export function parseM9ModPackage(
  bytes: Uint8Array,
  options: M9ModValidationOptions = {},
): M9ModPackage {
  return validateInternal(bytes, options).package;
}

/**
 * Deterministic packager: sanitizes text, canonicalizes asset base64 and
 * recomputes `manifest.files` hashes and the package document bytes.
 */
export function encodeM9ModPackage(input: M9ModPackageDraftInput): Uint8Array {
  const text: M9ModTextEntry[] = (input.text ?? []).map((entry) => ({
    locale: 'zh-CN',
    key: entry.key,
    value: sanitizeM9ModText(entry.value).value,
  }));
  const assets: M9ModAsset[] = (input.assets ?? []).map((asset) => {
    const decoded = decodeBase64Strict(asset.bytesBase64);
    if (decoded === null) fail('MOD_ASSET_INVALID', `asset ${asset.path} bytesBase64 is not canonical base64`);
    return {
      path: asset.path,
      sha256: sha256BytesHex(decoded),
      bytesBase64: encodeBase64(decoded),
    };
  });
  const packs: ContentPack[] = input.content.packs.map((pack) => ({
    id: pack.id,
    version: pack.version,
    definitions: pack.definitions.map((definition) => ({
      id: definition.id,
      kind: definition.kind,
      version: definition.version,
      data: definition.data,
    })),
  }));
  const manifestInput = input.manifest;
  const files = buildLogicalFiles(packs, assets, text);
  const normalized: M9ModPackage = {
    format: input.format,
    formatVersion: input.formatVersion,
    manifest: {
      id: manifestInput.id,
      version: manifestInput.version,
      nameKey: manifestInput.nameKey,
      descriptionKey: manifestInput.descriptionKey,
      mode: manifestInput.mode,
      compatibleEngineRange: manifestInput.compatibleEngineRange,
      dependencies: manifestInput.dependencies.map(({ id, versionRange }) => ({ id, versionRange })),
      conflicts: [...manifestInput.conflicts],
      contentPackIds: [...manifestInput.contentPackIds],
      capabilities: [...manifestInput.capabilities],
      overrides: manifestInput.overrides.map(({ target, with: withId }) => ({ target, with: withId })),
      files,
    },
    content: { packs },
    assets,
    text,
  };
  const bytes = new TextEncoder().encode(`${JSON.stringify(normalized, null, 2)}\n`);
  if (bytes.byteLength > M9_MAX_PACKAGE_FILE_BYTES) {
    fail('MOD_TOO_LARGE', `encoded package exceeds ${M9_MAX_PACKAGE_FILE_BYTES} bytes`, 'package');
  }
  return bytes;
}
