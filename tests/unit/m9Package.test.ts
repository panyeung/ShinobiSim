import { readFileSync } from 'node:fs';
import path from 'node:path';

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';

import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';
import { canonicalJson, sha256Hex } from '../../src/simulation/core/hash';
import * as M9Types from '../../src/simulation/core/m9Types';
import {
  M9_MAX_DEPENDENCY_DEPTH,
  M9_MAX_MODS_INSTALLED,
  M9_MAX_MODS_PER_WORLD,
  M9_MAX_PACKAGE_ASSETS,
  M9_MAX_PACKAGE_ASSETS_TOTAL_BYTES,
  M9_MAX_PACKAGE_ASSET_BYTES,
  M9_MAX_PACKAGE_ASSET_DIMENSION,
  M9_MAX_PACKAGE_CONFLICTS,
  M9_MAX_PACKAGE_DEFINITIONS,
  M9_MAX_PACKAGE_DEPENDENCIES,
  M9_MAX_PACKAGE_FILES,
  M9_MAX_PACKAGE_FILE_BYTES,
  M9_MAX_PACKAGE_JSON_ARRAY_LENGTH,
  M9_MAX_PACKAGE_JSON_DEPTH,
  M9_MAX_PACKAGE_JSON_KEYS,
  M9_MAX_PACKAGE_OVERRIDES,
  M9_MAX_PACKAGE_PACKS,
  M9_MAX_PACKAGE_TEXT_ENTRIES,
  M9_MAX_PACKAGE_TEXT_VALUE_CHARS,
  M9_MOD_ASSET_PATH_PATTERN,
  M9_MOD_CAPABILITIES,
  M9_MOD_DEFINITION_KINDS,
  M9_MOD_ENGINE_RANGE_PATTERN,
  M9_MOD_ERROR_CODES,
  M9_MOD_FILE_PATH_PATTERN,
  M9_MOD_FROZEN_NAMESPACES,
  M9_MOD_ID_PATTERN,
  M9_MOD_PNG_MAGIC,
  M9_MOD_TEXT_KEY_PATTERN,
  M9_MOD_VERSION_PATTERN,
  M9_PACKAGE_FORMAT,
  M9_PACKAGE_FORMAT_VERSION,
  M9ModError,
  encodeM9ModPackage,
  parseM9ModPackage,
  sanitizeM9ModText,
  validateM9ModPackage,
  type M9ModErrorCode,
  type M9ModPackage,
  type M9ModValidationOptions,
  type M9ValidatedModPackage,
} from '../../src/modding/m9Package';

const ROOT = process.cwd();
const MOD_ID = 'm9-testmod';
const TRAIT_A = `${MOD_ID}:trait-a`;
const TRAIT_B = `${MOD_ID}:trait-b`;
const METER_A = `${MOD_ID}:meter-spirit`;
const RULE_ID = `${MOD_ID}:rule-breakthrough`;
const SCENARIO_ID = `${MOD_ID}:scenario-demo`;
const OTHER_MOD_ID = 'm9-othermod';
const OTHER_TRAIT_ID = `${OTHER_MOD_ID}:trait-x`;

const BASE_CONTEXT: M9ModValidationOptions = {
  resolvableDefinitions: createM9ContentRegistry().definitions(),
};

type LooseObj = Record<string, unknown>;

interface DocFile {
  path: unknown;
  sha256: unknown;
  [key: string]: unknown;
}
interface DocManifest {
  id: unknown;
  version: unknown;
  nameKey: unknown;
  descriptionKey: unknown;
  mode: unknown;
  compatibleEngineRange: unknown;
  dependencies: unknown;
  conflicts: unknown;
  contentPackIds: unknown;
  capabilities: unknown;
  overrides: unknown;
  files: DocFile[];
  [key: string]: unknown;
}
interface DocDefinition {
  id: unknown;
  kind: unknown;
  version: unknown;
  data: LooseObj;
  [key: string]: unknown;
}
interface DocPack {
  id: unknown;
  version: unknown;
  definitions: DocDefinition[];
  [key: string]: unknown;
}
interface DocContent {
  packs: DocPack[];
  [key: string]: unknown;
}
interface DocAsset {
  path: unknown;
  sha256?: unknown;
  bytesBase64: unknown;
  [key: string]: unknown;
}
interface DocTextEntry {
  locale: unknown;
  key: string;
  value: unknown;
  [key: string]: unknown;
}
interface Doc {
  format?: unknown;
  formatVersion?: unknown;
  manifest: DocManifest;
  content: DocContent;
  assets: DocAsset[];
  text: DocTextEntry[];
  [key: string]: unknown;
}
interface RuleChoiceDoc {
  choiceId?: unknown;
  weights?: LooseObj;
  cost?: LooseObj[];
  when?: unknown[];
  effects: unknown[];
  [key: string]: unknown;
}
interface RuleDataDoc extends LooseObj {
  labelKey?: unknown;
  descriptionKey?: unknown;
  trigger?: unknown;
  appliesTo?: unknown;
  capabilities?: unknown;
  conditions: unknown[];
  needMeterId?: unknown;
  choices: RuleChoiceDoc[];
  maxFiresPerWorld?: unknown;
}

function deleteField(target: object, key: string): void {
  delete (target as Record<string, unknown>)[key];
}

function makePng(width: number, height: number, totalBytes = 32): Uint8Array {
  const bytes = new Uint8Array(Math.max(totalBytes, 24));
  bytes.set(M9_MOD_PNG_MAGIC, 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function makeRuleData(): RuleDataDoc {
  return {
    labelKey: `${MOD_ID}:rule.breakthrough.label`,
    descriptionKey: `${MOD_ID}:rule.breakthrough.description`,
    trigger: { kind: 'monthly' },
    appliesTo: 'living_characters',
    capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
    conditions: [
      { kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' },
      { kind: 'character.hasAwakened', negate: true },
      { kind: 'character.meter', meterId: METER_A, op: 'gte', value: 2 },
    ],
    needMeterId: METER_A,
    choices: [
      {
        choiceId: 'awaken',
        weights: { needBP: 7_000, costBP: 3_000 },
        cost: [{ meterId: METER_A, amount: 2 }],
        effects: [
          { kind: 'trait.add', traitId: TRAIT_A },
          { kind: 'meter.add', meterId: METER_A, delta: -1 },
        ],
      },
      { choiceId: 'defer', weights: { needBP: 4_000, costBP: 6_000 }, cost: [], effects: [] },
    ],
    maxFiresPerWorld: 6,
  };
}

function makeTextEntries(): Array<{ locale: 'zh-CN'; key: string; value: string }> {
  return [
    [`${MOD_ID}:name.label`, '修行包'],
    [`${MOD_ID}:description.label`, '修行主题总转换包'],
    [`${MOD_ID}:scenario.label`, '翡翠修行'],
    [`${MOD_ID}:scenario.description`, '以修行规则驱动的自定义场景'],
    [`${MOD_ID}:rule.breakthrough.label`, '灵气突破'],
    [`${MOD_ID}:rule.breakthrough.description`, '累计灵气后觉醒'],
    [`${MOD_ID}:trait.a.label`, '觉醒印记'],
    [`${MOD_ID}:trait.b.label`, '延后印记'],
    [`${MOD_ID}:meter.label`, '灵气'],
    [`${MOD_ID}:choice.awaken.label`, '觉醒'],
    [`${MOD_ID}:choice.defer.label`, '等待'],
  ].map(([key, value]) => ({ locale: 'zh-CN' as const, key: key!, value: value! }));
}

function basePackageDoc(): Doc {
  return {
    format: M9_PACKAGE_FORMAT,
    formatVersion: M9_PACKAGE_FORMAT_VERSION,
    manifest: {
      id: MOD_ID,
      version: '1.0.0',
      nameKey: `${MOD_ID}:name.label`,
      descriptionKey: `${MOD_ID}:description.label`,
      mode: 'total-conversion',
      compatibleEngineRange: '>=0.11.0 <0.12.0',
      dependencies: [],
      conflicts: [],
      contentPackIds: [MOD_ID],
      capabilities: ['rules', 'traits', 'meters', 'scenarios'],
      overrides: [],
      files: [],
    },
    content: {
      packs: [
        {
          id: MOD_ID,
          version: '1.0.0',
          definitions: [
            { id: TRAIT_A, kind: 'm9_trait', version: '1.0.0', data: { labelKey: `${MOD_ID}:trait.a.label` } },
            { id: TRAIT_B, kind: 'm9_trait', version: '1.0.0', data: { labelKey: `${MOD_ID}:trait.b.label` } },
            {
              id: METER_A,
              kind: 'm9_meter',
              version: '1.0.0',
              data: { labelKey: `${MOD_ID}:meter.label`, min: 0, max: 10, initial: 3 },
            },
            { id: RULE_ID, kind: 'm9_rule', version: '1.0.0', data: makeRuleData() },
            {
              id: SCENARIO_ID,
              kind: 'm9_scenario',
              version: '1.0.0',
              data: {
                labelKey: `${MOD_ID}:scenario.label`,
                descriptionKey: `${MOD_ID}:scenario.description`,
                iconPath: 'assets/jade.png',
                modIds: [MOD_ID],
                baseRules: 'exclude',
              },
            },
          ],
        },
      ],
    },
    assets: [{ path: 'assets/jade.png', bytesBase64: toBase64(makePng(1, 1, 40)) }],
    text: makeTextEntries(),
  } as unknown as Doc;
}

function buildBytes(edit?: (doc: Doc) => void): Uint8Array {
  const doc = basePackageDoc();
  if (edit) edit(doc);
  return encodeM9ModPackage(doc as unknown as M9ModPackage);
}

function rawDoc(edit?: (doc: Doc) => void): Doc {
  const doc = JSON.parse(new TextDecoder().decode(buildBytes())) as Doc;
  if (edit) edit(doc);
  return doc;
}

/** Serializes a raw document without recomputing any hashes. */
function rawBytes(doc: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(doc));
}

function mutateBytes(edit: (doc: Doc) => void): Uint8Array {
  return rawBytes(rawDoc(edit));
}

/** Encodes a valid package, then tampers manifest.files without updating hashes. */
function tamperFiles(edit: (files: DocFile[]) => void): Uint8Array {
  const doc = rawDoc();
  edit(doc.manifest.files);
  return rawBytes(doc);
}

function expectErrorCode(
  bytes: Uint8Array,
  code: M9ModErrorCode,
  options: M9ModValidationOptions = BASE_CONTEXT,
): M9ModError {
  const snapshot = Array.from(bytes);
  let caught: unknown;
  try {
    validateM9ModPackage(bytes, options);
  } catch (error) {
    caught = error;
  }
  expect(caught, `expected ${code}`).toBeInstanceOf(M9ModError);
  const error = caught as M9ModError;
  expect(error.code).toBe(code);
  expect(M9Types.M9_MOD_ERROR_CODES).toContain(error.code);
  // Pure functions never mutate caller bytes and never write anything.
  expect(Array.from(bytes)).toEqual(snapshot);
  return error;
}

function definitionsOf(doc: Doc): DocDefinition[] {
  return doc.content.packs[0]!.definitions;
}

function ruleOf(doc: Doc): { data: RuleDataDoc } {
  return { data: definitionsOf(doc).find((definition) => definition.kind === 'm9_rule')!.data as unknown as RuleDataDoc };
}

function scenarioOf(doc: Doc): { data: LooseObj } {
  return { data: definitionsOf(doc).find((definition) => definition.kind === 'm9_scenario')!.data };
}

function definitionById(doc: Doc, id: string): DocDefinition {
  return definitionsOf(doc).find((definition) => definition.id === id)!;
}

describe('m9Package constants and closed tables (design §3.3)', () => {
  it('pins every §3.3 package constant to its frozen value', () => {
    expect(M9_PACKAGE_FORMAT).toBe('shinobi-mod');
    expect(M9_PACKAGE_FORMAT_VERSION).toBe(1);
    expect(M9_MAX_PACKAGE_FILE_BYTES).toBe(1_048_576);
    expect(M9_MAX_PACKAGE_FILE_BYTES).toBe(1024 * 1024);
    expect(M9_MAX_PACKAGE_PACKS).toBe(4);
    expect(M9_MAX_PACKAGE_DEFINITIONS).toBe(128);
    expect(M9_MAX_PACKAGE_FILES).toBe(64);
    expect(M9_MAX_PACKAGE_DEPENDENCIES).toBe(16);
    expect(M9_MAX_PACKAGE_CONFLICTS).toBe(16);
    expect(M9_MAX_PACKAGE_OVERRIDES).toBe(8);
    expect(M9_MAX_PACKAGE_ASSETS).toBe(16);
    expect(M9_MAX_PACKAGE_ASSET_BYTES).toBe(65_536);
    expect(M9_MAX_PACKAGE_ASSETS_TOTAL_BYTES).toBe(524_288);
    expect(M9_MAX_PACKAGE_ASSET_DIMENSION).toBe(512);
    expect(M9_MAX_PACKAGE_TEXT_ENTRIES).toBe(128);
    expect(M9_MAX_PACKAGE_TEXT_VALUE_CHARS).toBe(512);
    expect(M9_MAX_MODS_INSTALLED).toBe(16);
    expect(M9_MAX_MODS_PER_WORLD).toBe(8);
    expect(M9_MAX_DEPENDENCY_DEPTH).toBe(6);
    expect(M9_MAX_PACKAGE_JSON_DEPTH).toBe(32);
    expect(M9_MAX_PACKAGE_JSON_KEYS).toBe(512);
    expect(M9_MAX_PACKAGE_JSON_ARRAY_LENGTH).toBe(1_024);
    expect(M9_MOD_PNG_MAGIC).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect([...M9_MOD_CAPABILITIES]).toEqual(['rules', 'traits', 'meters', 'scenarios']);
    expect([...M9_MOD_DEFINITION_KINDS]).toEqual(['m9_rule', 'm9_trait', 'm9_meter', 'm9_scenario']);
    expect([...M9_MOD_FROZEN_NAMESPACES]).toEqual([
      'core', 'shinobi-m1', 'shinobi-m2', 'shinobi-m3', 'shinobi-m4',
      'shinobi-m5', 'shinobi-m6', 'shinobi-m7', 'shinobi-m8', 'shinobi-m9',
    ]);
  });

  it('pins the package id/version/range/key/asset/file patterns', () => {
    expect(M9_MOD_ID_PATTERN.test('ab')).toBe(true);
    expect(M9_MOD_ID_PATTERN.test(MOD_ID)).toBe(true);
    expect(M9_MOD_ID_PATTERN.test('a')).toBe(false);
    expect(M9_MOD_ID_PATTERN.test('A-mod')).toBe(false);
    expect(M9_MOD_ID_PATTERN.test('a'.repeat(41))).toBe(false);
    expect(M9_MOD_VERSION_PATTERN.test('1.0.0')).toBe(true);
    expect(M9_MOD_VERSION_PATTERN.test('1.0')).toBe(false);
    expect(M9_MOD_VERSION_PATTERN.test('1.0.0-beta')).toBe(false);
    expect(M9_MOD_ENGINE_RANGE_PATTERN.test('>=0.11.0 <0.12.0')).toBe(true);
    expect(M9_MOD_ENGINE_RANGE_PATTERN.test('>=0.11.0')).toBe(false);
    expect(M9_MOD_ENGINE_RANGE_PATTERN.test('>= 0.11.0 <0.12.0')).toBe(false);
    expect(M9_MOD_TEXT_KEY_PATTERN.test(`${MOD_ID}:scenario.label`)).toBe(true);
    expect(M9_MOD_TEXT_KEY_PATTERN.test('no-namespace')).toBe(false);
    expect(M9_MOD_TEXT_KEY_PATTERN.test('m9:')).toBe(false);
    expect(M9_MOD_ASSET_PATH_PATTERN.test('assets/jade.png')).toBe(true);
    expect(M9_MOD_ASSET_PATH_PATTERN.test('assets/jade.svg')).toBe(false);
    expect(M9_MOD_ASSET_PATH_PATTERN.test('assets/../jade.png')).toBe(false);
    expect(M9_MOD_FILE_PATH_PATTERN.test('content/pack-1.json')).toBe(true);
    expect(M9_MOD_FILE_PATH_PATTERN.test('assets/jade.png')).toBe(true);
    expect(M9_MOD_FILE_PATH_PATTERN.test('text/zh-CN.json')).toBe(false);
    expect(M9_MOD_FILE_PATH_PATTERN.test('other/file.json')).toBe(false);
  });

  it('re-exports the single-source MOD_* code table from m9Types', () => {
    expect(M9_MOD_ERROR_CODES).toBe(M9Types.M9_MOD_ERROR_CODES);
    expect(M9_MOD_ERROR_CODES).toHaveLength(45);
    const error = new M9ModError('MOD_TOO_LARGE', 'too big', 'package');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('M9ModError');
    expect(error.code).toBe('MOD_TOO_LARGE');
    expect(error.path).toBe('package');
    expect(error.message).toContain('MOD_TOO_LARGE');
  });
});

describe('m9Package valid package validation and hash contract (design §6.1, I-36)', () => {
  it('accepts the canonical fixture-shaped package and computes every hash from canonical JSON', () => {
    const bytes = buildBytes();
    const result: M9ValidatedModPackage = validateM9ModPackage(bytes, BASE_CONTEXT);
    const parsed: M9ModPackage = parseM9ModPackage(bytes, BASE_CONTEXT);
    expect(result.package).toEqual(parsed);
    expect(result.manifest).toEqual(parsed.manifest);
    expect(result.sanitizedCount).toBe(0);
    expect(result.packageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.packageHash).toBe(sha256Hex(canonicalJson({
      format: parsed.format,
      formatVersion: parsed.formatVersion,
      manifest: parsed.manifest,
      content: parsed.content,
      assets: parsed.assets,
      text: parsed.text,
    })));
    expect(result.packHashes).toEqual(parsed.content.packs.map((pack) => sha256Hex(canonicalJson(pack))));
    expect(result.textHash).toBe(sha256Hex(canonicalJson(parsed.text)));
    expect(parsed.format).toBe('shinobi-mod');
    expect(parsed.formatVersion).toBe(1);
    const paths = parsed.manifest.files.map((file) => file.path);
    expect(paths).toEqual(['assets/jade.png', 'content/pack-1.json', 'text/zh-CN.json']);
    expect(parsed.manifest.files.find((file) => file.path === 'content/pack-1.json')!.sha256)
      .toBe(result.packHashes[0]);
    expect(parsed.manifest.files.find((file) => file.path === 'text/zh-CN.json')!.sha256)
      .toBe(result.textHash);
    const assetHash = bytesToHex(sha256(Buffer.from(parsed.assets[0]!.bytesBase64, 'base64')));
    expect(parsed.manifest.files.find((file) => file.path === 'assets/jade.png')!.sha256).toBe(assetHash);
  });

  it('is deterministic and round-trips parse(encode(parse(bytes))) with the same packageHash', () => {
    const bytes = buildBytes();
    const first = validateM9ModPackage(bytes, BASE_CONTEXT);
    const second = validateM9ModPackage(bytes, BASE_CONTEXT);
    expect(second.packageHash).toBe(first.packageHash);
    expect(canonicalJson(second.package)).toBe(canonicalJson(first.package));

    const encodedOnce = encodeM9ModPackage(first.package);
    const reparsed = validateM9ModPackage(encodedOnce, BASE_CONTEXT);
    expect(reparsed.packageHash).toBe(first.packageHash);
    expect(reparsed.packHashes).toEqual(first.packHashes);
    const encodedTwice = encodeM9ModPackage(reparsed.package);
    expect(Array.from(encodedTwice)).toEqual(Array.from(encodedOnce));
    expect(Array.from(encodedOnce)).toEqual(Array.from(bytes));
    const third = validateM9ModPackage(
      encodeM9ModPackage(parseM9ModPackage(encodedTwice, BASE_CONTEXT)),
      BASE_CONTEXT,
    );
    expect(third.packageHash).toBe(first.packageHash);
  });

  it('normalizes optional assets/text to arrays and hashes the normalized shape', () => {
    const doc = basePackageDoc();
    deleteField(doc, 'assets');
    deleteField(doc, 'text');
    doc.manifest.nameKey = 'm9.scenarios.standard.label';
    doc.manifest.descriptionKey = 'm9.scenarios.standard.description';
    doc.manifest.mode = 'content';
    doc.manifest.capabilities = ['traits'];
    doc.content.packs[0].definitions = [
      { id: TRAIT_A, kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'm9.scenarios.standard.label' } },
    ];
    const bytes = encodeM9ModPackage(doc as unknown as M9ModPackage);
    const result = validateM9ModPackage(bytes, {
      resolvableDefinitions: BASE_CONTEXT.resolvableDefinitions,
      localizationKeys: ['m9.scenarios.standard.label', 'm9.scenarios.standard.description'],
    });
    expect(result.package.assets).toEqual([]);
    expect(result.package.text).toEqual([]);
    expect(result.manifest.files.map((file) => file.path)).toEqual([
      'content/pack-1.json', 'text/zh-CN.json',
    ]);
    expect(result.manifest.files[1]!.sha256).toBe(sha256Hex(canonicalJson([])));
  });
});

describe('m9Package sanitization (design §6.2, I-40)', () => {
  it('sanitizes NFC, C0/C1 controls, bidi overrides and reports sanitizedCount', () => {
    const strip = sanitizeM9ModText;
    expect(strip('plain')).toEqual({ value: 'plain', sanitized: false, codePointLength: 5 });
    expect(strip('line\nbreak\ttab')).toEqual({ value: 'line\nbreak\ttab', sanitized: false, codePointLength: 14 });
    expect(strip('cafe\u0301')).toEqual({ value: 'café', sanitized: true, codePointLength: 4 });
    expect(strip('a\u0000\u0007\u001fb')).toEqual({ value: 'ab', sanitized: true, codePointLength: 2 });
    expect(strip('a\u007f\u0080\u009fb')).toEqual({ value: 'ab', sanitized: true, codePointLength: 2 });
    expect(strip('a\u200e\u200f\u202a\u202e\u2066\u2069b')).toEqual({ value: 'ab', sanitized: true, codePointLength: 2 });
    expect(strip('\u0007')).toEqual({ value: '', sanitized: true, codePointLength: 0 });
    expect(strip('字'.repeat(512)).codePointLength).toBe(512);
    expect(strip('字'.repeat(512)).sanitized).toBe(false);
  });

  it('accepts text that only differs by sanitization and counts it, keeping hashes consistent', () => {
    const bytes = mutateBytes((doc) => {
      const entry = doc.text.find((item) => item.key === `${MOD_ID}:scenario.label`)!;
      // Decomposed + bidi/control chars that clean back to the original canonical value.
      entry.value = `\u202e${'翡翠修行'.normalize('NFD')}\u0007`;
    });
    const result = validateM9ModPackage(bytes, BASE_CONTEXT);
    expect(result.sanitizedCount).toBe(1);
    expect(result.package.text.find((entry) => entry.key === `${MOD_ID}:scenario.label`)!.value).toBe('翡翠修行');
    const reparsed = validateM9ModPackage(encodeM9ModPackage(result.package), BASE_CONTEXT);
    expect(reparsed.packageHash).toBe(result.packageHash);
    expect(reparsed.sanitizedCount).toBe(0);
  });

  it('rejects empty (or fully stripped) and overlong text values', () => {
    expectErrorCode(buildBytes((doc) => {
      doc.text[0].value = '';
    }), 'MOD_TEXT_INVALID');
    expectErrorCode(buildBytes((doc) => {
      doc.text[0].value = '\u0000\u202e';
    }), 'MOD_TEXT_INVALID');
    expect(validateM9ModPackage(buildBytes((doc) => {
      doc.text[0].value = 'a'.repeat(512);
    }), BASE_CONTEXT).package.text[0]!.value).toHaveLength(512);
    expectErrorCode(buildBytes((doc) => {
      doc.text[0].value = '字'.repeat(513);
    }), 'MOD_TEXT_TOO_LONG');
    // 512 code points of 4-byte astral characters stay within the code-point bound.
    expect(validateM9ModPackage(buildBytes((doc) => {
      doc.text[0].value = '😀'.repeat(512);
    }), BASE_CONTEXT).package.text[0]!.value).toBe('😀'.repeat(512));
    expectErrorCode(buildBytes((doc) => {
      doc.text[0].value = '😀'.repeat(513);
    }), 'MOD_TEXT_TOO_LONG');
    expect(M9_MAX_PACKAGE_TEXT_VALUE_CHARS).toBe(512);
  });
});

describe('m9Package pre-parse guards (design §6.2, I-40)', () => {
  it('enforces the 1,048,576 B file bound at cap and cap + 1', () => {
    const withPad = (extra: number): Uint8Array => buildBytes((doc) => {
      doc.content.packs[0].definitions.push({
        id: `${MOD_ID}:pad-${'a'.repeat(extra)}`,
        kind: 'm9_trait',
        version: '1.0.0',
        data: { labelKey: `${MOD_ID}:trait.a.label` },
      });
    });
    const zeroPad = withPad(0).byteLength;
    const atCap = withPad(M9_MAX_PACKAGE_FILE_BYTES - zeroPad);
    expect(atCap.byteLength).toBe(M9_MAX_PACKAGE_FILE_BYTES);
    expect(() => validateM9ModPackage(atCap, BASE_CONTEXT)).not.toThrow();
    // Append one JSON whitespace byte to cross the cap without re-encoding.
    const overCap = new Uint8Array(atCap.byteLength + 1);
    overCap.set(atCap, 0);
    overCap[atCap.byteLength] = 0x20;
    expect(overCap.byteLength).toBe(M9_MAX_PACKAGE_FILE_BYTES + 1);
    expectErrorCode(overCap, 'MOD_TOO_LARGE');
    // The packager itself refuses to emit an oversized document.
    expect(() => withPad(M9_MAX_PACKAGE_FILE_BYTES - zeroPad + 1)).toThrow(M9ModError);
  });

  it('rejects malformed JSON, non-object roots and bad UTF-8 with MOD_INVALID_JSON', () => {
    expectErrorCode(new TextEncoder().encode('{'), 'MOD_INVALID_JSON');
    expectErrorCode(new TextEncoder().encode('not json'), 'MOD_INVALID_JSON');
    expectErrorCode(new TextEncoder().encode('[]'), 'MOD_INVALID_JSON');
    expectErrorCode(new TextEncoder().encode('"string"'), 'MOD_INVALID_JSON');
    expectErrorCode(new TextEncoder().encode('null'), 'MOD_INVALID_JSON');
    expectErrorCode(new TextEncoder().encode('42'), 'MOD_INVALID_JSON');
    expectErrorCode(new Uint8Array([0xff, 0xfe, 0xfd]), 'MOD_INVALID_JSON');
  });

  it('enforces JSON depth 32, object keys 512 and array length 1024 before schema validation', () => {
    const depthDoc = (containers: number): string => {
      // Root object is depth 1; each nested array adds one.
      return `{"x":${'['.repeat(containers - 1)}${']'.repeat(containers - 1)}}`;
    };
    expectErrorCode(new TextEncoder().encode(depthDoc(32)), 'MOD_UNSUPPORTED_FORMAT');
    expectErrorCode(new TextEncoder().encode(depthDoc(33)), 'MOD_TOO_COMPLEX');

    const keysDoc = (count: number): string => {
      const entries = Array.from({ length: count }, (_, index) => `"k${index}":1`).join(',');
      return `{"format":"unknown","x":{${entries}}}`;
    };
    expectErrorCode(new TextEncoder().encode(keysDoc(512)), 'MOD_UNSUPPORTED_FORMAT');
    expectErrorCode(new TextEncoder().encode(keysDoc(513)), 'MOD_TOO_COMPLEX');

    const arrayDoc = (count: number): string => JSON.stringify({
      format: 'unknown', x: Array.from({ length: count }, () => 1),
    });
    expectErrorCode(new TextEncoder().encode(arrayDoc(1_024)), 'MOD_UNSUPPORTED_FORMAT');
    expectErrorCode(new TextEncoder().encode(arrayDoc(1_025)), 'MOD_TOO_COMPLEX');

    // Complexity is checked before manifest limits: 1024 dependencies hits MOD_LIMIT, 1025 is too complex.
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.dependencies = Array.from({ length: 1_024 }, (_, index) => ({
        id: `dep-${index}`, versionRange: '>=1.0.0 <2.0.0',
      }));
    }), 'MOD_LIMIT');
    const tooComplexDeps = rawDoc((doc) => {
      doc.manifest.dependencies = Array.from({ length: 1_025 }, (_, index) => ({
        id: `dep-${index}`, versionRange: '>=1.0.0 <2.0.0',
      }));
    });
    expectErrorCode(rawBytes(tooComplexDeps), 'MOD_TOO_COMPLEX');
  });

  it('rejects unsupported format and formatVersion with MOD_UNSUPPORTED_FORMAT', () => {
    expectErrorCode(mutateBytes((doc) => { doc.format = 'other-mod'; }), 'MOD_UNSUPPORTED_FORMAT');
    expectErrorCode(mutateBytes((doc) => { doc.formatVersion = 2; }), 'MOD_UNSUPPORTED_FORMAT');
    expectErrorCode(mutateBytes((doc) => { deleteField(doc, 'format'); }), 'MOD_UNSUPPORTED_FORMAT');
  });
});

describe('m9Package manifest structural validation (design §6.1, §8.4)', () => {
  it('rejects missing/extra manifest fields and wrong types with MOD_MANIFEST_INVALID', () => {
    expectErrorCode(mutateBytes((doc) => { deleteField(doc.manifest, 'id'); }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { deleteField(doc.manifest, 'mode'); }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { deleteField(doc.manifest, 'files'); }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { deleteField(doc.manifest, 'capabilities'); }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.extra = true; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.id = 42; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.mode = 'replace'; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.capabilities = ['rules', 'unknown']; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.capabilities = ['rules', 'rules']; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.dependencies = 'none'; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.files = []; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.nameKey = ''; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.extraTop = true; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { deleteField(doc, 'manifest'); }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.files[0].sha256 = 'not-a-hash'; }), 'MOD_MANIFEST_INVALID');
  });

  it('enforces manifest id, version, engine range and engine compatibility syntax', () => {
    expectErrorCode(mutateBytes((doc) => { doc.manifest.id = 'Bad_Id'; }), 'MOD_ID_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.id = 'a'; }), 'MOD_ID_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.id = 'shinobi-m8'; }), 'MOD_DEFINITION_CONFLICT');
    expectErrorCode(mutateBytes((doc) => { doc.manifest.version = '1.0'; }), 'MOD_VERSION_INVALID');
    expectErrorCode(buildBytes((doc) => {
      doc.manifest.version = '1.0.65536';
      doc.content.packs[0].version = '1.0.65536';
    }), 'MOD_VERSION_INVALID');
    expect(() => validateM9ModPackage(buildBytes((doc) => {
      doc.manifest.version = '1.0.65535';
      doc.content.packs[0].version = '1.0.65535';
    }), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(mutateBytes((doc) => { doc.manifest.compatibleEngineRange = '>=0.11.0'; }), 'MOD_RANGE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.compatibleEngineRange = '>=0.11.0 <0.12.65536';
    }), 'MOD_RANGE_INVALID');
    expectErrorCode(buildBytes((doc) => {
      doc.manifest.compatibleEngineRange = '>=0.10.0 <0.11.0';
    }), 'MOD_INCOMPATIBLE_ENGINE');
    expectErrorCode(buildBytes((doc) => {
      doc.manifest.compatibleEngineRange = '>=0.11.1 <0.12.0';
    }), 'MOD_INCOMPATIBLE_ENGINE');
    expect(() => validateM9ModPackage(buildBytes((doc) => {
      doc.manifest.compatibleEngineRange = '>=0.11.0 <0.11.1';
    }), BASE_CONTEXT)).not.toThrow();
  });

  it('validates dependency, conflict and contentPackIds lists', () => {
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.dependencies = [{ id: 'Bad_Dep', versionRange: '>=1.0.0 <2.0.0' }];
    }), 'MOD_ID_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.dependencies = [{ id: OTHER_MOD_ID, versionRange: '>=1.0.0' }];
    }), 'MOD_RANGE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.dependencies = [
        { id: OTHER_MOD_ID, versionRange: '>=1.0.0 <2.0.0' },
        { id: OTHER_MOD_ID, versionRange: '>=1.0.0 <2.0.0' },
      ];
    }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.dependencies = [{ id: MOD_ID, versionRange: '>=1.0.0 <2.0.0' }];
    }), 'MOD_DEPENDENCY_CYCLE');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.conflicts = ['Bad_Conflict'];
    }), 'MOD_ID_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.conflicts = [OTHER_MOD_ID, OTHER_MOD_ID];
    }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.contentPackIds = [];
    }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.contentPackIds = [MOD_ID, MOD_ID];
    }), 'MOD_PACK_ID_MISMATCH');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.contentPackIds = [OTHER_MOD_ID];
    }), 'MOD_PACK_ID_MISMATCH');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.contentPackIds = ['bad_pack'];
    }), 'MOD_ID_INVALID');
  });

  it('validates packs, pack identity and definitions', () => {
    expectErrorCode(mutateBytes((doc) => { doc.content = { packs: [] }; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.content.extra = 1; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.content.packs[0].extra = 1; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.content.packs[0].id = 'Bad_Pack'; }), 'MOD_ID_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.content.packs[0].id = OTHER_MOD_ID; }), 'MOD_PACK_ID_MISMATCH');
    expectErrorCode(mutateBytes((doc) => { doc.content.packs[0].version = '1.0'; }), 'MOD_VERSION_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.content.packs[0].version = '2.0.0'; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.content.packs[0]!.definitions = 'none' as unknown as DocDefinition[];
    }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.content.packs[0].definitions[0].extra = 1; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.content.packs[0].definitions[0].version = ''; }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => { doc.content.packs[0].definitions[0].id = 'BadDef'; }), 'MOD_ID_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.content.packs[0].definitions[0].id = 'other-ns:trait-a';
    }), 'MOD_DEFINITION_CONFLICT');
    expectErrorCode(mutateBytes((doc) => {
      doc.content.packs[0].definitions[0].id = 'shinobi-m8:trait-a';
    }), 'MOD_DEFINITION_CONFLICT');
    expectErrorCode(mutateBytes((doc) => {
      doc.content.packs[0].definitions[1].id = doc.content.packs[0].definitions[0].id;
    }), 'MOD_DEFINITION_CONFLICT');
    expectErrorCode(mutateBytes((doc) => {
      doc.content.packs[0].definitions[0].kind = 'm9_unknown';
    }), 'MOD_DEFINITION_KIND_UNKNOWN');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.capabilities = ['traits', 'meters', 'scenarios'];
    }), 'MOD_DEFINITION_KIND_UNKNOWN');
    expectErrorCode(mutateBytes((doc) => {
      doc.content.packs[0].definitions[0].data = { labelKey: `${MOD_ID}:trait.a.label`, extra: true };
    }), 'MOD_MANIFEST_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      const definition = doc.content.packs[0]!.definitions.find((item) => item.kind === 'm9_meter')!;
      definition.data.max = 1_001;
    }), 'MOD_MANIFEST_INVALID');
  });
});

describe('m9Package §6.4 limit table at cap and cap + 1 (design §3.3, §6.4)', () => {
  it('accepts 4 packs and rejects 5 with MOD_LIMIT; logical files peak below M9_MAX_PACKAGE_FILES', () => {
    const withPacks = (count: number): Uint8Array => buildBytes((doc) => {
      const definitions = doc.content.packs[0].definitions;
      doc.content.packs = Array.from({ length: count }, () => ({
        id: MOD_ID, version: '1.0.0', definitions: [],
      }));
      doc.content.packs[0].definitions = definitions;
    });
    expect(() => validateM9ModPackage(withPacks(4), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(withPacks(5), 'MOD_LIMIT');
    expect(M9_MAX_PACKAGE_PACKS + M9_MAX_PACKAGE_ASSETS + 1).toBeLessThanOrEqual(M9_MAX_PACKAGE_FILES);
  });

  it('accepts 128 definitions and rejects 129 with MOD_LIMIT', () => {
    const build = (traits: number): Uint8Array => buildBytes((doc) => {
      const definitions: Array<Record<string, unknown>> = [];
      for (let index = 0; index < traits; index += 1) {
        definitions.push({
          id: `${MOD_ID}:trait-t${index}`,
          kind: 'm9_trait',
          version: '1.0.0',
          data: { labelKey: `${MOD_ID}:trait.a.label` },
        });
      }
      for (let index = 0; index < 32; index += 1) {
        definitions.push({
          id: `${MOD_ID}:meter-m${index}`,
          kind: 'm9_meter',
          version: '1.0.0',
          data: { labelKey: `${MOD_ID}:meter.label`, min: 0, max: 10, initial: 0 },
        });
      }
      for (let index = 0; index < 32; index += 1) {
        definitions.push({
          id: `${MOD_ID}:scenario-s${index}`,
          kind: 'm9_scenario',
          version: '1.0.0',
          data: {
            labelKey: `${MOD_ID}:scenario.label`,
            descriptionKey: `${MOD_ID}:scenario.description`,
            modIds: [MOD_ID],
            baseRules: 'exclude',
          },
        });
      }
      doc.content.packs[0]!.definitions = definitions as unknown as DocDefinition[];
      doc.manifest.capabilities = ['traits', 'meters', 'scenarios'];
      deleteField(doc, 'assets');
    });
    const atCap = build(64);
    expect(atCap.byteLength).toBeLessThanOrEqual(M9_MAX_PACKAGE_FILE_BYTES);
    expect(() => validateM9ModPackage(atCap, BASE_CONTEXT)).not.toThrow();
    expectErrorCode(build(65), 'MOD_LIMIT');
    expect(M9_MAX_PACKAGE_DEFINITIONS).toBe(128);
  });

  it('enforces M9_MAX_RULES_ACTIVE / TRAITS / METERS definition counts', () => {
    const buildTraits = (count: number): Uint8Array => buildBytes((doc) => {
      doc.content.packs[0].definitions = Array.from({ length: count }, (_, index) => ({
        id: `${MOD_ID}:trait-t${index}`,
        kind: 'm9_trait',
        version: '1.0.0',
        data: { labelKey: `${MOD_ID}:trait.a.label` },
      }));
      doc.manifest.capabilities = ['traits'];
      doc.manifest.mode = 'content';
      deleteField(doc, 'assets');
      doc.text = doc.text.filter((entry: { key: string }) => entry.key === `${MOD_ID}:trait.a.label`
        || entry.key === `${MOD_ID}:name.label` || entry.key === `${MOD_ID}:description.label`);
    });
    expect(() => validateM9ModPackage(buildTraits(64), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(buildTraits(65), 'MOD_LIMIT');

    const buildMeters = (count: number): Uint8Array => buildBytes((doc) => {
      doc.content.packs[0].definitions = Array.from({ length: count }, (_, index) => ({
        id: `${MOD_ID}:meter-m${index}`,
        kind: 'm9_meter',
        version: '1.0.0',
        data: { labelKey: `${MOD_ID}:meter.label`, min: 0, max: 1, initial: 0 },
      }));
      doc.manifest.capabilities = ['meters'];
      doc.manifest.mode = 'content';
      deleteField(doc, 'assets');
      doc.text = doc.text.filter((entry: { key: string }) => entry.key === `${MOD_ID}:meter.label`
        || entry.key === `${MOD_ID}:name.label` || entry.key === `${MOD_ID}:description.label`);
    });
    expect(() => validateM9ModPackage(buildMeters(32), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(buildMeters(33), 'MOD_LIMIT');

    const simpleRule = (index: number): Record<string, unknown> => ({
      id: `${MOD_ID}:rule-r${index}`,
      kind: 'm9_rule',
      version: '1.0.0',
      data: {
        labelKey: `${MOD_ID}:rule.breakthrough.label`,
        trigger: { kind: 'monthly' },
        appliesTo: 'living_characters',
        capabilities: ['write:traits', 'emit:events'],
        conditions: [],
        choices: [{
          choiceId: 'act',
          weights: { needBP: 5_000, costBP: 5_000 },
          effects: [{ kind: 'trait.add', traitId: `${MOD_ID}:trait-t0` }],
        }],
        maxFiresPerWorld: 1,
      },
    });
    const buildRules = (count: number): Uint8Array => buildBytes((doc) => {
      doc.content.packs[0]!.definitions = [
        { id: `${MOD_ID}:trait-t0`, kind: 'm9_trait', version: '1.0.0', data: { labelKey: `${MOD_ID}:trait.a.label` } },
        ...Array.from({ length: count }, (_, index) => simpleRule(index)),
      ] as unknown as DocDefinition[];
      doc.manifest.capabilities = ['rules', 'traits'];
      doc.manifest.mode = 'content';
      deleteField(doc, 'assets');
      doc.text = doc.text.filter((entry: { key: string }) => entry.key === `${MOD_ID}:trait.a.label`
        || entry.key === `${MOD_ID}:rule.breakthrough.label` || entry.key === `${MOD_ID}:name.label`
        || entry.key === `${MOD_ID}:description.label`);
    });
    expect(() => validateM9ModPackage(buildRules(64), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(buildRules(65), 'MOD_LIMIT');
  });

  it('enforces dependency, conflict, override and asset count limits', () => {
    expect(() => validateM9ModPackage(buildBytes((doc) => {
      doc.manifest.dependencies = Array.from({ length: 16 }, (_, index) => ({
        id: `dep-${index}`, versionRange: '>=1.0.0 <2.0.0',
      }));
    }), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(buildBytes((doc) => {
      doc.manifest.dependencies = Array.from({ length: 17 }, (_, index) => ({
        id: `dep-${index}`, versionRange: '>=1.0.0 <2.0.0',
      }));
    }), 'MOD_LIMIT');

    expect(() => validateM9ModPackage(buildBytes((doc) => {
      doc.manifest.conflicts = Array.from({ length: 16 }, (_, index) => `conflict-${index}`);
    }), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(buildBytes((doc) => {
      doc.manifest.conflicts = Array.from({ length: 17 }, (_, index) => `conflict-${index}`);
    }), 'MOD_LIMIT');

    const overrideContext: M9ModValidationOptions = {
      ...BASE_CONTEXT,
      resolvableDefinitions: [
        ...(BASE_CONTEXT.resolvableDefinitions ?? []),
        ...Array.from({ length: 9 }, (_, index) => ({
          id: `${OTHER_MOD_ID}:trait-x${index}`, kind: 'm9_trait', data: { labelKey: 'x' },
        })),
      ],
    };
    const buildOverrides = (count: number): Uint8Array => buildBytes((doc) => {
      doc.content.packs[0].definitions = [
        ...doc.content.packs[0].definitions,
        ...Array.from({ length: count }, (_, index) => ({
          id: `${MOD_ID}:trait-over${index}`,
          kind: 'm9_trait',
          version: '1.0.0',
          data: { labelKey: `${MOD_ID}:trait.a.label` },
        })),
      ];
      doc.manifest.overrides = Array.from({ length: count }, (_, index) => ({
        target: `${OTHER_MOD_ID}:trait-x${index}`,
        with: `${MOD_ID}:trait-over${index}`,
      }));
    });
    expect(() => validateM9ModPackage(buildOverrides(8), overrideContext)).not.toThrow();
    expectErrorCode(buildOverrides(9), 'MOD_LIMIT', overrideContext);
    expect(M9_MAX_PACKAGE_OVERRIDES).toBe(8);

    const buildAssets = (count: number): Uint8Array => buildBytes((doc) => {
      doc.assets = Array.from({ length: count }, (_, index) => ({
        path: `assets/a${index}.png`,
        bytesBase64: toBase64(makePng(1, 1, 24)),
      }));
      deleteField(scenarioOf(doc).data, 'iconPath');
    });
    expect(() => validateM9ModPackage(buildAssets(16), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(buildAssets(17), 'MOD_LIMIT');
  });

  it('enforces text entry count and files count limits', () => {
    const buildText = (count: number): Uint8Array => buildBytes((doc) => {
      const base = makeTextEntries();
      doc.text = [
        ...base,
        ...Array.from({ length: count - base.length }, (_, index) => ({
          locale: 'zh-CN',
          key: `${MOD_ID}:pad-${index}`,
          value: 'v',
        })),
      ];
    });
    expect(() => validateM9ModPackage(buildText(128), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(buildText(129), 'MOD_LIMIT');
    expect(M9_MAX_PACKAGE_TEXT_ENTRIES).toBe(128);

    // The logical file set is bounded by packs + assets + text (max 4 + 16 + 1 = 21 < 64),
    // so the 64-entry cap is enforced by arithmetic; cap + 1 (= 65) still hits MOD_LIMIT.
    const buildFiles = (count: number): Uint8Array => {
      const doc = rawDoc();
      doc.manifest.files = Array.from({ length: count }, (_, index) => ({
        path: `content/pack-${index + 1}.json`, sha256: 'a'.repeat(64),
      }));
      return rawBytes(doc);
    };
    expectErrorCode(buildFiles(65), 'MOD_LIMIT');
    expectErrorCode(buildFiles(64), 'MOD_FILES_MISMATCH');
  });

  it('enforces PNG single and total asset byte bounds with exact boundary values', () => {
    const onePng = (size: number): Uint8Array => buildBytes((doc) => {
      doc.assets = [{ path: 'assets/jade.png', bytesBase64: toBase64(makePng(1, 1, size)) }];
    });
    expect(() => validateM9ModPackage(onePng(65_536), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(onePng(65_537), 'MOD_ASSET_TOO_LARGE');
    expectErrorCode(onePng(M9_MAX_PACKAGE_ASSET_BYTES + 1), 'MOD_ASSET_TOO_LARGE');
    expect(M9_MAX_PACKAGE_ASSET_BYTES).toBe(65_536);

    const totalPng = (sizes: number[]): Uint8Array => buildBytes((doc) => {
      doc.assets = sizes.map((size, index) => ({
        path: `assets/p${index}.png`, bytesBase64: toBase64(makePng(1, 1, size)),
      }));
      deleteField(scenarioOf(doc).data, 'iconPath');
    });
    const atTotal = totalPng([65_536, 65_536, 65_536, 65_536, 65_536, 65_536, 65_536, 65_536]);
    expect(atTotal.byteLength).toBeLessThanOrEqual(M9_MAX_PACKAGE_FILE_BYTES);
    expect(() => validateM9ModPackage(atTotal, BASE_CONTEXT)).not.toThrow();
    // 524,289 = 7 * 65,536 + 65,513 + 24 (each asset within the 64 KiB single-file bound).
    const overTotal = totalPng([65_536, 65_536, 65_536, 65_536, 65_536, 65_536, 65_536, 65_513, 24]);
    expectErrorCode(overTotal, 'MOD_ASSET_LIMIT');
    expect(M9_MAX_PACKAGE_ASSETS_TOTAL_BYTES).toBe(524_288);
  });

  it('enforces PNG IHDR dimension bounds 1..512', () => {
    const withDimensions = (width: number, height: number): Uint8Array => buildBytes((doc) => {
      doc.assets = [{ path: 'assets/jade.png', bytesBase64: toBase64(makePng(width, height, 32)) }];
    });
    expect(() => validateM9ModPackage(withDimensions(512, 512), BASE_CONTEXT)).not.toThrow();
    expect(() => validateM9ModPackage(withDimensions(1, 1), BASE_CONTEXT)).not.toThrow();
    expectErrorCode(withDimensions(513, 1), 'MOD_ASSET_DIMENSION');
    expectErrorCode(withDimensions(1, 513), 'MOD_ASSET_DIMENSION');
    expectErrorCode(withDimensions(0, 1), 'MOD_ASSET_DIMENSION');
    expectErrorCode(withDimensions(1, 0), 'MOD_ASSET_DIMENSION');
  });
});

describe('m9Package asset validation (design §6.2, §8.4)', () => {
  it('rejects non-PNG assets, malformed paths, bad base64, bad magic, truncated IHDR and hash mismatches', () => {
    expectErrorCode(mutateBytes((doc) => {
      doc.assets[0].path = 'assets/jade.svg';
    }), 'MOD_ASSET_TYPE');
    expectErrorCode(mutateBytes((doc) => {
      doc.assets[0].path = 'assets/jade.txt';
    }), 'MOD_ASSET_TYPE');
    expectErrorCode(mutateBytes((doc) => {
      doc.assets[0].path = 'assets/Bad.png';
    }), 'MOD_ASSET_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.assets[0].path = 'other/jade.png';
    }), 'MOD_ASSET_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.assets.push({ ...doc.assets[0] });
    }), 'MOD_ASSET_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.assets[0].bytesBase64 = '!!!not-base64!!!';
    }), 'MOD_ASSET_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.assets[0].sha256 = 'not-a-hash';
    }), 'MOD_ASSET_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      deleteField(doc.assets[0]!, 'sha256');
    }), 'MOD_ASSET_INVALID');
    const emptyAssetDoc = rawDoc();
    emptyAssetDoc.assets = [{ path: 'assets/jade.png', sha256: '0'.repeat(64), bytesBase64: '' }];
    expectErrorCode(rawBytes(emptyAssetDoc), 'MOD_ASSET_INVALID');
    expectErrorCode(buildBytes((doc) => {
      const bytes = makePng(1, 1, 32);
      bytes[0] = 0x00;
      doc.assets = [{ path: 'assets/jade.png', bytesBase64: toBase64(bytes) }];
    }), 'MOD_ASSET_INVALID');
    expectErrorCode(buildBytes((doc) => {
      const bytes = makePng(1, 1, 32);
      bytes[15] = 0x00;
      doc.assets = [{ path: 'assets/jade.png', bytesBase64: toBase64(bytes) }];
    }), 'MOD_ASSET_INVALID');
    expectErrorCode(buildBytes((doc) => {
      doc.assets = [{ path: 'assets/jade.png', bytesBase64: toBase64(new Uint8Array([0x89, 0x50, 0x4e])) }];
    }), 'MOD_ASSET_INVALID');
    // Valid PNG of a different shape than the manifest hash -> hash mismatch.
    expectErrorCode(mutateBytes((doc) => {
      doc.assets[0].bytesBase64 = toBase64(makePng(2, 2, 40));
    }), 'MOD_HASH_MISMATCH');
    expectErrorCode(tamperFiles((files) => {
      files.find((file) => file.path === 'assets/jade.png')!.sha256 = 'f'.repeat(64);
    }), 'MOD_HASH_MISMATCH');
  });

  it('requires iconPath to reference a packaged asset', () => {
    expectErrorCode(buildBytes((doc) => {
      deleteField(doc, 'assets');
    }), 'MOD_ASSET_MISSING');
    expectErrorCode(buildBytes((doc) => {
      doc.assets = [{ path: 'assets/other.png', bytesBase64: toBase64(makePng(1, 1, 24)) }];
    }), 'MOD_ASSET_MISSING');
    expectErrorCode(mutateBytes((doc) => {
      scenarioOf(doc).data.iconPath = 'assets/Icon.svg';
    }), 'MOD_SCENARIO_INVALID');
  });
});

describe('m9Package text and localization key validation (design §5.1, §6.2)', () => {
  it('rejects malformed entries, bad keys, duplicates and missing keys', () => {
    expectErrorCode(mutateBytes((doc) => {
      doc.text[0] = { locale: 'en-US', key: `${MOD_ID}:x`, value: 'v' };
    }), 'MOD_TEXT_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.text[0] = { locale: 'zh-CN', key: 'no-namespace', value: 'v' };
    }), 'MOD_TEXT_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.text[0] = { locale: 'zh-CN', key: `${MOD_ID}:x`, value: 42 };
    }), 'MOD_TEXT_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.text[0] = { locale: 'zh-CN', key: `${MOD_ID}:x`, value: 'v', extra: 1 };
    }), 'MOD_TEXT_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.text.push({ ...doc.text[0] });
    }), 'MOD_TEXT_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      doc.text = doc.text.filter((entry: { key: string }) => entry.key !== `${MOD_ID}:rule.breakthrough.label`);
    }), 'MOD_TEXT_KEY_MISSING');
    expectErrorCode(mutateBytes((doc) => {
      doc.text = doc.text.filter((entry: { key: string }) => entry.key !== `${MOD_ID}:name.label`);
    }), 'MOD_TEXT_KEY_MISSING');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.descriptionKey = `${MOD_ID}:unknown.description`;
    }), 'MOD_TEXT_KEY_MISSING');
    expectErrorCode(mutateBytes((doc) => {
      definitionById(doc, TRAIT_A).data.labelKey = `${MOD_ID}:missing.trait.label`;
    }), 'MOD_TEXT_KEY_MISSING');
    expectErrorCode(mutateBytes((doc) => {
      doc.text = 'none' as unknown as DocTextEntry[];
    }), 'MOD_MANIFEST_INVALID');
  });

  it('resolves non-package keys through options.localizationKeys', () => {
    const bytes = buildBytes((doc) => {
      doc.text = doc.text.filter((entry: { key: string }) => entry.key !== `${MOD_ID}:name.label`);
      doc.manifest.nameKey = 'm9.scenarios.standard.label';
    });
    expect(() => validateM9ModPackage(bytes, {
      ...BASE_CONTEXT,
      localizationKeys: ['m9.scenarios.standard.label'],
    })).not.toThrow();
    expectErrorCode(bytes, 'MOD_TEXT_KEY_MISSING');
  });
});

describe('m9Package DSL definition validation (design §5.1–§5.4, §8.4)', () => {
  it('rejects malformed rules, predicates, effects and capabilities with unique codes', () => {
    expectErrorCode(mutateBytes((doc) => { ruleOf(doc).data.extra = true; }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => { ruleOf(doc).data.maxFiresPerWorld = 0; }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => { ruleOf(doc).data.maxFiresPerWorld = 1_001; }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.conditions = Array.from({ length: 9 }, () => ({ kind: 'character.living' }));
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices = Array.from({ length: 5 }, (_, index) => ({
        choiceId: `c${index}`, weights: { needBP: 5_000, costBP: 5_000 }, effects: [],
      }));
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[1].effects = [
        { kind: 'trait.add', traitId: TRAIT_A },
        { kind: 'trait.add', traitId: TRAIT_B },
        { kind: 'trait.add', traitId: TRAIT_A },
        { kind: 'trait.add', traitId: TRAIT_B },
        { kind: 'trait.add', traitId: TRAIT_A },
      ];
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[1].cost = [
        { meterId: METER_A, amount: 1 }, { meterId: METER_A, amount: 1 }, { meterId: METER_A, amount: 1 },
      ];
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[1].cost = [{ meterId: METER_A, amount: 0 }];
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[1].cost = [{ meterId: METER_A, amount: 1 }, { meterId: METER_A, amount: 1 }];
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[1].when = Array.from({ length: 5 }, () => ({ kind: 'character.living' }));
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[1].choiceId = 'Bad Choice';
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[1].choiceId = ruleOf(doc).data.choices[0].choiceId;
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[0].weights = { needBP: 7_000, costBP: 2_999 };
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[0].weights = { needBP: 7_000, costBP: 3_001 };
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      for (const choice of ruleOf(doc).data.choices) choice.effects = [];
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.trigger = { kind: 'event', eventTypes: [] };
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.trigger = { kind: 'event', eventTypes: ['character_born', 'character_born'] };
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.trigger = {
        kind: 'event',
        eventTypes: [
          'character_born', 'character_died', 'controlled_character_changed',
          'breakthrough_achieved', 'historical_start_selected',
        ],
      };
    }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => { ruleOf(doc).data.trigger = { kind: 'daily' }; }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => { ruleOf(doc).data.appliesTo = 'all_characters'; }), 'MOD_RULE_INVALID');
    expectErrorCode(mutateBytes((doc) => { ruleOf(doc).data.choices[0].weight = 1; }), 'MOD_RULE_INVALID');

    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.conditions[0] = { kind: 'character.unknown' };
    }), 'MOD_PREDICATE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.conditions[0] = {
        kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1', extra: 1,
      };
    }), 'MOD_PREDICATE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.conditions[0] = { kind: 'character.hasAwakened', negate: false };
    }), 'MOD_PREDICATE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.conditions[0] = { kind: 'world.monthIndex', op: 'gte', value: 1.5 };
    }), 'MOD_PREDICATE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.conditions[0] = { kind: 'world.monthIndex', op: 'between', value: 1 };
    }), 'MOD_PREDICATE_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[0].effects[0] = { kind: 'frozen.write', traitId: TRAIT_A };
    }), 'MOD_EFFECT_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[0].effects[1] = { kind: 'meter.add', meterId: METER_A, delta: 1_001 };
    }), 'MOD_EFFECT_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[0].effects[1] = { kind: 'meter.add', meterId: METER_A, delta: -1_001 };
    }), 'MOD_EFFECT_INVALID');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.capabilities = ['read:frozen', 'write:traits', 'write:meters', 'emit:events', 'write:all'];
    }), 'MOD_CAPABILITY_UNKNOWN');
  });

  it('enforces capability coverage for read:frozen, write:traits, write:meters and emit:events', () => {
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.capabilities = ['write:traits', 'write:meters', 'emit:events'];
    }), 'MOD_CAPABILITY_MISSING');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.capabilities = ['read:frozen', 'write:meters', 'emit:events'];
    }), 'MOD_CAPABILITY_MISSING');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.capabilities = ['read:frozen', 'write:traits', 'emit:events'];
    }), 'MOD_CAPABILITY_MISSING');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.capabilities = ['read:frozen', 'write:traits', 'write:meters'];
    }), 'MOD_CAPABILITY_MISSING');
    // A rule without conditions or when clauses needs no read:frozen.
    const noRead = buildBytes((doc) => {
      const rule = ruleOf(doc);
      rule.data.conditions = [];
      rule.data.choices[0].when = [];
      rule.data.capabilities = ['write:traits', 'write:meters', 'emit:events'];
    });
    expect(() => validateM9ModPackage(noRead, BASE_CONTEXT)).not.toThrow();
  });

  it('accepts every closed predicate kind, including all frozen-content references', () => {
    const predicates: Array<Record<string, unknown>> = [
      { kind: 'character.living' },
      { kind: 'character.controlled' },
      { kind: 'character.ageMonths', op: 'gte', value: 0 },
      { kind: 'character.hasTrait', traitId: TRAIT_A },
      { kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' },
      { kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-01' },
      { kind: 'character.holdsArtifact' },
      { kind: 'character.holdsArtifact', artifactId: 'shinobi-m7:artifact-founder-seal' },
      { kind: 'character.holdsOffice' },
      { kind: 'character.holdsOffice', officeId: 'shinobi-m3:office-authority-s1' },
      { kind: 'character.skillXp', skillId: 'taijutsu', op: 'gte', value: 0 },
      { kind: 'character.meter', meterId: METER_A, op: 'gte', value: 0 },
      { kind: 'character.hasAwakened' },
      { kind: 'character.inProvince', provinceId: 'shinobi-m1:location-hidden-leaf' },
      { kind: 'character.inProvince', provinceId: 'shinobi-m3:province-p4' },
      { kind: 'world.monthIndex', op: 'gte', value: 0 },
      { kind: 'world.traitCount', traitId: TRAIT_A, op: 'gte', value: 0 },
      { kind: 'rule.fires', op: 'lt', value: 6 },
    ];
    for (const predicate of predicates) {
      const bytes = buildBytes((doc) => {
        ruleOf(doc).data.conditions = [predicate];
      });
      expect(() => validateM9ModPackage(bytes, BASE_CONTEXT), JSON.stringify(predicate)).not.toThrow();
    }
  });

  it('enforces predicate, effect, cost, needMeter and cross-mod reference resolution', () => {
    const predicateCases: Array<[Record<string, unknown>, M9ModErrorCode]> = [
      [{ kind: 'character.hasTrait', traitId: `${MOD_ID}:trait-missing` }, 'MOD_PREDICATE_REFERENCE'],
      [{ kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-999' }, 'MOD_PREDICATE_REFERENCE'],
      [{ kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-999' }, 'MOD_PREDICATE_REFERENCE'],
      [{ kind: 'character.holdsArtifact', artifactId: 'shinobi-m7:artifact-missing' }, 'MOD_PREDICATE_REFERENCE'],
      [{ kind: 'character.holdsOffice', officeId: 'shinobi-m3:office-missing' }, 'MOD_PREDICATE_REFERENCE'],
      [{ kind: 'character.inProvince', provinceId: 'shinobi-m3:province-missing' }, 'MOD_PREDICATE_REFERENCE'],
      [{ kind: 'character.meter', meterId: `${MOD_ID}:meter-missing`, op: 'gte', value: 0 }, 'MOD_PREDICATE_REFERENCE'],
      [{ kind: 'character.hasTrait', traitId: OTHER_TRAIT_ID }, 'MOD_UNRESOLVED_REFERENCE'],
      [{ kind: 'character.meter', meterId: `${OTHER_MOD_ID}:meter-x`, op: 'gte', value: 0 }, 'MOD_UNRESOLVED_REFERENCE'],
      [{ kind: 'character.hasTrait', traitId: METER_A }, 'MOD_PREDICATE_REFERENCE'],
    ];
    for (const [predicate, code] of predicateCases) {
      expectErrorCode(mutateBytes((doc) => {
        ruleOf(doc).data.conditions = [predicate];
      }), code);
    }

    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[0].effects[0] = { kind: 'trait.add', traitId: `${MOD_ID}:trait-missing` };
    }), 'MOD_EFFECT_REFERENCE');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[0].effects[1] = { kind: 'meter.add', meterId: `${MOD_ID}:meter-missing`, delta: 1 };
    }), 'MOD_EFFECT_REFERENCE');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[0].effects[0] = { kind: 'trait.add', traitId: OTHER_TRAIT_ID };
    }), 'MOD_UNRESOLVED_REFERENCE');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.choices[0].cost = [{ meterId: `${MOD_ID}:meter-missing`, amount: 1 }];
    }), 'MOD_EFFECT_REFERENCE');
    expectErrorCode(mutateBytes((doc) => {
      ruleOf(doc).data.needMeterId = `${MOD_ID}:meter-missing`;
    }), 'MOD_PREDICATE_REFERENCE');

    // With closure definitions supplied, a cross-mod trait reference resolves.
    const crossMod = buildBytes((doc) => {
      ruleOf(doc).data.conditions = [
        { kind: 'character.hasTrait', traitId: OTHER_TRAIT_ID },
        { kind: 'character.meter', meterId: METER_A, op: 'gte', value: 1 },
      ];
    });
    expectErrorCode(crossMod, 'MOD_UNRESOLVED_REFERENCE');
    expect(() => validateM9ModPackage(crossMod, {
      ...BASE_CONTEXT,
      resolvableDefinitions: [
        ...(BASE_CONTEXT.resolvableDefinitions ?? []),
        { id: OTHER_TRAIT_ID, kind: 'm9_trait', data: { labelKey: 'x' } },
      ],
    })).not.toThrow();
  });

  it('enforces scenario semantics, mode combinations and overrides', () => {
    expectErrorCode(buildBytes((doc) => {
      scenarioOf(doc).data.baseRules = 'include';
    }), 'MOD_SCENARIO_INVALID');
    expectErrorCode(buildBytes((doc) => {
      doc.manifest.mode = 'content';
    }), 'MOD_SCENARIO_INVALID');
    expectErrorCode(buildBytes((doc) => {
      scenarioOf(doc).data.modIds = [OTHER_MOD_ID];
    }), 'MOD_SCENARIO_INVALID');
    expectErrorCode(buildBytes((doc) => {
      scenarioOf(doc).data.modIds = [MOD_ID, MOD_ID];
    }), 'MOD_SCENARIO_INVALID');
    expectErrorCode(buildBytes((doc) => {
      doc.content.packs[0]!.definitions = doc.content.packs[0]!.definitions
        .filter((entry) => entry.kind !== 'm9_scenario');
      doc.manifest.capabilities = ['rules', 'traits', 'meters'];
    }), 'MOD_MANIFEST_INVALID');

    const overrideContext: M9ModValidationOptions = {
      ...BASE_CONTEXT,
      resolvableDefinitions: [
        ...(BASE_CONTEXT.resolvableDefinitions ?? []),
        { id: `${OTHER_MOD_ID}:trait-x`, kind: 'm9_trait', data: { labelKey: 'x' } },
        { id: `${OTHER_MOD_ID}:bloodline-x`, kind: 'm5_bloodline', data: {} },
        { id: `${OTHER_MOD_ID}:rule-x`, kind: 'm9_rule', data: {} },
      ],
    };
    const withOverride = (target: string, withId = TRAIT_A, duplicate = false): Uint8Array => buildBytes((doc) => {
      doc.manifest.overrides = duplicate
        ? [{ target, with: withId }, { target, with: `${MOD_ID}:trait-b` }]
        : [{ target, with: withId }];
    });
    expect(() => validateM9ModPackage(withOverride(`${OTHER_MOD_ID}:trait-x`), overrideContext)).not.toThrow();
    expectErrorCode(withOverride('shinobi-m8:trait-x'), 'MOD_OVERRIDE_FORBIDDEN', overrideContext);
    expectErrorCode(withOverride('core:trait-x'), 'MOD_OVERRIDE_FORBIDDEN', overrideContext);
    expectErrorCode(withOverride('no-namespace'), 'MOD_OVERRIDE_FORBIDDEN', overrideContext);
    expectErrorCode(withOverride(`${OTHER_MOD_ID}:bloodline-x`), 'MOD_OVERRIDE_FORBIDDEN', overrideContext);
    expectErrorCode(withOverride(`${OTHER_MOD_ID}:trait-x`, TRAIT_A, true), 'MOD_OVERRIDE_CONFLICT', overrideContext);
    expectErrorCode(withOverride(`${OTHER_MOD_ID}:missing-x`), 'MOD_OVERRIDE_TARGET_MISSING', overrideContext);
    expectErrorCode(withOverride(`${OTHER_MOD_ID}:rule-x`, TRAIT_A), 'MOD_MANIFEST_INVALID', overrideContext);
    expectErrorCode(withOverride(`${OTHER_MOD_ID}:trait-x`, `${MOD_ID}:trait-missing`), 'MOD_MANIFEST_INVALID', overrideContext);
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.overrides = [{ target: `${OTHER_MOD_ID}:trait-x` }];
    }), 'MOD_MANIFEST_INVALID', overrideContext);
  });

  it('enforces the files manifest exact set, ordering and per-file hashes', () => {
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.files = doc.manifest.files.filter((file) => file.path !== 'text/zh-CN.json');
    }), 'MOD_FILES_MISMATCH');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.files.push({ path: 'content/pack-2.json', sha256: 'a'.repeat(64) });
    }), 'MOD_FILES_MISMATCH');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.files.reverse();
    }), 'MOD_FILES_MISMATCH');
    expectErrorCode(mutateBytes((doc) => {
      doc.manifest.files.push({ ...doc.manifest.files[0] });
    }), 'MOD_FILES_MISMATCH');
    expectErrorCode(tamperFiles((files) => {
      files.find((file) => file.path === 'content/pack-1.json')!.sha256 = 'b'.repeat(64);
    }), 'MOD_HASH_MISMATCH');
    expectErrorCode(mutateBytes((doc) => {
      doc.text[0].value = 'tampered';
    }), 'MOD_HASH_MISMATCH');
  });
});

describe('m9Package purity and layer boundary (design §2.5, I-36 zero writes)', () => {
  it('is a pure module: no persistence/workers/app/engine imports, no eval, clock, RNG or storage', () => {
    const source = readFileSync(path.join(ROOT, 'src/modding/m9Package.ts'), 'utf8');
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/gu)].map((match) => match[1]!);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(
        /(\/persistence\/|\/workers\/|\/app\/|\/core\/m\d*Engine|m9State|m9Content|m9Engine)/u.test(specifier),
        specifier,
      ).toBe(false);
    }
    const forbiddenTokens = [
      'Math.random', 'Date.now', 'new Date', 'performance.now', 'fetch(', 'eval(',
      'new Function', 'localStorage', 'indexedDB', 'setTimeout', 'setInterval', 'crypto.',
      'RngStreams', 'structuredClone',
    ];
    for (const token of forbiddenTokens) {
      expect(source.includes(token), token).toBe(false);
    }
  });

  it('leaves caller input untouched and accepts a fresh valid package after a rejection', () => {
    const bad = mutateBytes((doc) => { doc.format = 'nope'; });
    const snapshot = Array.from(bad);
    expect(() => validateM9ModPackage(bad, BASE_CONTEXT)).toThrow(M9ModError);
    expect(Array.from(bad)).toEqual(snapshot);
    const good = buildBytes();
    expect(validateM9ModPackage(good, BASE_CONTEXT).packageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(() => validateM9ModPackage(bad, BASE_CONTEXT)).toThrow(M9ModError);
  });
});
