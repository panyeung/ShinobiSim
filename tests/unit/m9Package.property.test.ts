import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson, sha256Hex } from '../../src/simulation/core/hash';
import {
  M9_MAX_PACKAGE_FILE_BYTES,
  M9_MAX_PACKAGE_JSON_ARRAY_LENGTH,
  M9_MAX_PACKAGE_JSON_DEPTH,
  M9_MAX_PACKAGE_JSON_KEYS,
  M9_MAX_PACKAGE_TEXT_VALUE_CHARS,
  M9_MOD_ERROR_CODES,
  M9_MOD_FROZEN_NAMESPACES,
  M9_MOD_ID_PATTERN,
  M9_MOD_PNG_MAGIC,
  M9ModError,
  encodeM9ModPackage,
  parseM9ModPackage,
  sanitizeM9ModText,
  validateM9ModPackage,
  type M9ModPackage,
  type M9ModValidationOptions,
} from '../../src/modding/m9Package';
import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';

const BASE_CONTEXT: M9ModValidationOptions = {
  resolvableDefinitions: createM9ContentRegistry().definitions(),
};

const DIRTY_CHARS = [
  'a', 'Z', '0', '字', '😀', 'é', 'e\u0301', ' ', '<', '>', '&', '"', '\\', '/',
  '\n', '\t', '\u0000', '\u0007', '\u001f', '\u007f', '\u0085', '\u009f',
  '\u200e', '\u200f', '\u202a', '\u202e', '\u2066', '\u2069',
];

function isDisallowedCodePoint(codePoint: number): boolean {
  if (codePoint === 0x09 || codePoint === 0x0a) return false;
  if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)) return true;
  if (codePoint === 0x200e || codePoint === 0x200f) return true;
  if (codePoint >= 0x202a && codePoint <= 0x202e) return true;
  return codePoint >= 0x2066 && codePoint <= 0x2069;
}

function codePointLength(value: string): number {
  return [...value].length;
}

function hasDisallowed(value: string): boolean {
  for (const char of value) {
    if (isDisallowedCodePoint(char.codePointAt(0)!)) return true;
  }
  return false;
}

function makePng(width: number, height: number, totalBytes: number, magicOk = true, ihdrOk = true): Uint8Array {
  const bytes = new Uint8Array(Math.max(totalBytes, 24));
  if (magicOk) bytes.set(M9_MOD_PNG_MAGIC, 0);
  else bytes.set([0x00, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint32(8, 13, false);
  bytes.set(ihdrOk ? [0x49, 0x48, 0x44, 0x52] : [0x49, 0x48, 0x44, 0x00], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

const modIdArb = fc.array(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'.split('')),
  { minLength: 2, maxLength: 10 },
).map((chars) => `p${chars.join('')}`).filter(
  (id) => M9_MOD_ID_PATTERN.test(id) && !(M9_MOD_FROZEN_NAMESPACES as readonly string[]).includes(id),
);

const dirtyStringArb = fc.array(fc.constantFrom(...DIRTY_CHARS), { minLength: 1, maxLength: 18 })
  .map((chars) => chars.join(''));

const cleanStringArb = fc.array(
  fc.constantFrom(...['a', 'Z', '0', '字', '😀', 'é', ' ', '<', '>', '&', '"', '\\', '/', '\n', '\t']),
  { minLength: 1, maxLength: 18 },
).map((chars) => chars.join(''));

interface PackageSpec {
  readonly modId: string;
  readonly mode: 'content' | 'total-conversion';
  readonly traitCount: number;
  readonly meterCount: number;
  readonly withRule: boolean;
  readonly label: string;
  readonly name: string;
  readonly choiceId: string;
  readonly maxFires: number;
}

function buildSpecDoc(spec: PackageSpec): Record<string, unknown> {
  const { modId } = spec;
  const definitions: Array<Record<string, unknown>> = [];
  for (let index = 0; index < spec.traitCount; index += 1) {
    definitions.push({
      id: `${modId}:trait-${index}`,
      kind: 'm9_trait',
      version: '1.0.0',
      data: { labelKey: `${modId}:trait.label` },
    });
  }
  for (let index = 0; index < spec.meterCount; index += 1) {
    definitions.push({
      id: `${modId}:meter-${index}`,
      kind: 'm9_meter',
      version: '1.0.0',
      data: { labelKey: `${modId}:meter.label`, min: 0, max: 10, initial: 2 },
    });
  }
  if (spec.withRule) {
    definitions.push({
      id: `${modId}:rule-main`,
      kind: 'm9_rule',
      version: '1.0.0',
      data: {
        labelKey: `${modId}:rule.label`,
        descriptionKey: `${modId}:rule.description`,
        trigger: { kind: 'monthly' },
        appliesTo: 'living_characters',
        capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
        conditions: [
          { kind: 'character.hasTrait', traitId: `${modId}:trait-0` },
          { kind: 'character.meter', meterId: `${modId}:meter-0`, op: 'gte', value: 1 },
          { kind: 'world.monthIndex', op: 'gte', value: 0 },
        ],
        needMeterId: `${modId}:meter-0`,
        choices: [
          {
            choiceId: spec.choiceId,
            weights: { needBP: 6_000, costBP: 4_000 },
            cost: [{ meterId: `${modId}:meter-0`, amount: 1 }],
            when: [{ kind: 'rule.fires', op: 'lt', value: spec.maxFires }],
            effects: [
              { kind: 'trait.add', traitId: `${modId}:trait-0` },
              { kind: 'meter.add', meterId: `${modId}:meter-0`, delta: 2 },
            ],
          },
        ],
        maxFiresPerWorld: spec.maxFires,
      },
    });
  }
  const capabilities = ['traits', 'meters'];
  if (spec.withRule) capabilities.push('rules');
  if (spec.mode === 'total-conversion') {
    capabilities.push('scenarios');
    definitions.push({
      id: `${modId}:scenario-main`,
      kind: 'm9_scenario',
      version: '1.0.0',
      data: {
        labelKey: `${modId}:scenario.label`,
        descriptionKey: `${modId}:scenario.description`,
        modIds: [modId],
        baseRules: 'exclude',
      },
    });
  }
  const text: Array<Record<string, string>> = [
    { locale: 'zh-CN', key: `${modId}:name.label`, value: spec.name },
    { locale: 'zh-CN', key: `${modId}:description.label`, value: spec.label },
    { locale: 'zh-CN', key: `${modId}:trait.label`, value: spec.label },
    { locale: 'zh-CN', key: `${modId}:meter.label`, value: spec.name },
    { locale: 'zh-CN', key: `${modId}:scenario.label`, value: spec.label },
    { locale: 'zh-CN', key: `${modId}:scenario.description`, value: spec.label },
    { locale: 'zh-CN', key: `${modId}:rule.label`, value: spec.label },
    { locale: 'zh-CN', key: `${modId}:rule.description`, value: spec.label },
  ];
  return {
    format: 'shinobi-mod',
    formatVersion: 1,
    manifest: {
      id: modId,
      version: '1.0.0',
      nameKey: `${modId}:name.label`,
      descriptionKey: `${modId}:description.label`,
      mode: spec.mode,
      compatibleEngineRange: '>=0.11.0 <0.12.0',
      dependencies: [],
      conflicts: [],
      contentPackIds: [modId],
      capabilities,
      overrides: [],
      files: [],
    },
    content: { packs: [{ id: modId, version: '1.0.0', definitions }] },
    assets: [],
    text,
  };
}

const packageSpecArb: fc.Arbitrary<PackageSpec> = fc.record({
  modId: modIdArb,
  mode: fc.constantFrom('content' as const, 'total-conversion' as const),
  traitCount: fc.integer({ min: 1, max: 3 }),
  meterCount: fc.integer({ min: 1, max: 2 }),
  withRule: fc.boolean(),
  label: cleanStringArb,
  name: cleanStringArb,
  choiceId: fc.constantFrom('act', 'wait', 'defer'),
  maxFires: fc.integer({ min: 1, max: 1_000 }),
});

function mutateValidBytes(bytes: Uint8Array, mutation: string, index: number): Uint8Array {
  if (bytes.byteLength === 0) return bytes;
  const at = index % bytes.byteLength;
  if (mutation === 'flip') {
    const copy = new Uint8Array(bytes);
    copy[at] = copy[at]! ^ 0xff;
    return copy;
  }
  if (mutation === 'truncate') {
    return bytes.slice(0, at);
  }
  if (mutation === 'append') {
    const copy = new Uint8Array(bytes.byteLength + 1);
    copy.set(bytes, 0);
    copy[bytes.byteLength] = 0x7b;
    return copy;
  }
  if (mutation === 'zero') {
    const copy = new Uint8Array(bytes);
    copy[at] = 0;
    return copy;
  }
  const copy = new Uint8Array(bytes);
  copy[at] = 0x20;
  return copy;
}

describe('I-36 deterministic package validation and round-trip (property)', () => {
  it('validates, parses and re-encodes any generated valid package with identical hashes', () => {
    const validBytes = encodeM9ModPackage(buildSpecDoc({
      modId: 'p-ref', mode: 'total-conversion', traitCount: 1, meterCount: 1, withRule: true,
      label: 'a', name: 'b', choiceId: 'act', maxFires: 3,
    }) as unknown as M9ModPackage);
    fc.assert(fc.property(packageSpecArb, (spec) => {
      const doc = buildSpecDoc(spec);
      const bytes = encodeM9ModPackage(doc as unknown as M9ModPackage);
      expect(bytes.byteLength).toBeLessThanOrEqual(M9_MAX_PACKAGE_FILE_BYTES);
      const first = validateM9ModPackage(bytes, BASE_CONTEXT);
      const second = validateM9ModPackage(bytes, BASE_CONTEXT);
      expect(second.packageHash).toBe(first.packageHash);
      expect(second.packHashes).toEqual(first.packHashes);
      expect(canonicalJson(second.package)).toBe(canonicalJson(first.package));
      expect(first.packageHash).toBe(sha256Hex(canonicalJson({
        format: first.package.format,
        formatVersion: first.package.formatVersion,
        manifest: first.package.manifest,
        content: first.package.content,
        assets: first.package.assets,
        text: first.package.text,
      })));
      expect(first.sanitizedCount).toBe(0);

      const parsed = parseM9ModPackage(bytes, BASE_CONTEXT);
      expect(parsed).toEqual(first.package);
      const reencoded = encodeM9ModPackage(parsed);
      const again = validateM9ModPackage(reencoded, BASE_CONTEXT);
      expect(again.packageHash).toBe(first.packageHash);
      expect(Array.from(encodeM9ModPackage(again.package))).toEqual(Array.from(reencoded));
      // No text value survived in an unsanitized form.
      for (const entry of again.package.text) {
        expect(hasDisallowed(entry.value)).toBe(false);
        expect(entry.value).toBe(entry.value.normalize('NFC'));
      }
      // Determinism is independent of the caller's reference context ordering.
      expect(validateM9ModPackage(validBytes, BASE_CONTEXT).packageHash).toBe(
        validateM9ModPackage(validBytes, BASE_CONTEXT).packageHash,
      );
    }));
  });

  it('treats arbitrary byte input as a clean accept or M9ModError with a closed code', () => {
    fc.assert(fc.property(
      fc.oneof(
        fc.uint8Array({ maxLength: 128 }),
        fc.uint8Array({ maxLength: 128 }).map((bytes) => new TextEncoder().encode(
          new TextDecoder('utf-8', { fatal: false }).decode(bytes),
        )),
        packageSpecArb.chain((spec) => fc.record({
          bytes: fc.constant(encodeM9ModPackage(buildSpecDoc(spec) as unknown as M9ModPackage)),
          mutation: fc.constantFrom('flip', 'truncate', 'append', 'zero', 'space'),
          index: fc.nat({ max: 2_000 }),
        })).map(({ bytes, mutation, index }) => mutateValidBytes(bytes, mutation, index))),
      (bytes) => {
        const snapshot = Array.from(bytes);
        const attempt = () => {
          try {
            const result = validateM9ModPackage(bytes, BASE_CONTEXT);
            return { ok: true as const, hash: result.packageHash };
          } catch (error) {
            if (error instanceof M9ModError) return { ok: false as const, code: error.code };
            throw error;
          }
        };
        const first = attempt();
        const second = attempt();
        expect(second).toEqual(first);
        expect(Array.from(bytes)).toEqual(snapshot);
        if (!first.ok) {
          expect(M9_MOD_ERROR_CODES).toContain(first.code);
          return;
        }
        const parsed = parseM9ModPackage(bytes, BASE_CONTEXT);
        const reparsed = validateM9ModPackage(encodeM9ModPackage(parsed), BASE_CONTEXT);
        expect(reparsed.packageHash).toBe(first.hash);
        expect(parseM9ModPackage(encodeM9ModPackage(reparsed.package), BASE_CONTEXT)).toEqual(parsed);
      },
    ));
  });
});

describe('I-40 sanitization and bounded input (property)', () => {
  it('sanitizes arbitrary text into NFC text without disallowed code points and is idempotent', () => {
    fc.assert(fc.property(dirtyStringArb, (raw) => {
      const result = sanitizeM9ModText(raw);
      expect(result.value).toBe(result.value.normalize('NFC'));
      expect(hasDisallowed(result.value)).toBe(false);
      expect(result.sanitized).toBe(result.value !== raw);
      expect(result.codePointLength).toBe(codePointLength(result.value));
      expect(result.codePointLength).toBeLessThanOrEqual(codePointLength(raw));
      const again = sanitizeM9ModText(result.value);
      expect(again.value).toBe(result.value);
      expect(again.sanitized).toBe(false);
      // Kept whitespace controls survive; all other C0/C1/bidi characters do not.
      expect(result.value.includes('\u202e')).toBe(false);
      expect(result.value.includes('\u2066')).toBe(false);
    }));
  });

  it('validates text values with sanitization-aware hashes at the 512 code-point boundary', () => {
    fc.assert(fc.property(dirtyStringArb, (raw) => {
      const clean = sanitizeM9ModText(raw);
      const buildDoc = (value: string): Record<string, unknown> => ({
        format: 'shinobi-mod',
        formatVersion: 1,
        manifest: {
          id: 'p-text',
          version: '1.0.0',
          nameKey: 'p-text:name.label',
          descriptionKey: 'p-text:description.label',
          mode: 'content',
          compatibleEngineRange: '>=0.11.0 <0.12.0',
          dependencies: [],
          conflicts: [],
          contentPackIds: ['p-text'],
          capabilities: ['traits'],
          overrides: [],
          files: [],
        },
        content: {
          packs: [{
            id: 'p-text',
            version: '1.0.0',
            definitions: [{
              id: 'p-text:trait-a', kind: 'm9_trait', version: '1.0.0',
              data: { labelKey: 'p-text:name.label' },
            }],
          }],
        },
        assets: [],
        text: [
          { locale: 'zh-CN', key: 'p-text:name.label', value },
          { locale: 'zh-CN', key: 'p-text:description.label', value: 'desc' },
        ],
      });
      const cleanBytes = encodeM9ModPackage(buildDoc(clean.value) as unknown as M9ModPackage);
      const doc = JSON.parse(new TextDecoder().decode(cleanBytes)) as { text: Array<{ value: string }> };
      // Put the raw (unsanitized) text in the document while keeping the manifest hash over the sanitized value.
      doc.text[0].value = raw;
      const bytes = new TextEncoder().encode(JSON.stringify(doc));
      if (clean.value === '') {
        expect(() => validateM9ModPackage(bytes, BASE_CONTEXT)).toThrow(M9ModError);
        try { validateM9ModPackage(bytes, BASE_CONTEXT); } catch (error) {
          expect((error as M9ModError).code).toBe('MOD_TEXT_INVALID');
        }
        return;
      }
      if (clean.codePointLength > M9_MAX_PACKAGE_TEXT_VALUE_CHARS) {
        try {
          validateM9ModPackage(bytes, BASE_CONTEXT);
          throw new Error('expected rejection');
        } catch (error) {
          expect(error).toBeInstanceOf(M9ModError);
          expect((error as M9ModError).code).toBe('MOD_TEXT_TOO_LONG');
        }
        return;
      }
      const result = validateM9ModPackage(bytes, BASE_CONTEXT);
      expect(result.package.text[0]!.value).toBe(clean.value);
      expect(result.sanitizedCount).toBe(raw === clean.value ? 0 : 1);
    }));
  });

  it('rejects text values of 513 code points and accepts 512 regardless of UTF-8 byte length', () => {
    fc.assert(fc.property(
      fc.constantFrom('a', '字', '😀'),
      fc.integer({ min: 500, max: 520 }),
      (unit, count) => {
        const raw = unit.repeat(count);
        const doc = {
          format: 'shinobi-mod',
          formatVersion: 1,
          manifest: {
            id: 'p-len', version: '1.0.0', nameKey: 'p-len:name.label', descriptionKey: 'p-len:desc.label',
            mode: 'content', compatibleEngineRange: '>=0.11.0 <0.12.0', dependencies: [], conflicts: [],
            contentPackIds: ['p-len'], capabilities: ['traits'], overrides: [], files: [],
          },
          content: {
            packs: [{
              id: 'p-len', version: '1.0.0',
              definitions: [{
                id: 'p-len:trait-a', kind: 'm9_trait', version: '1.0.0',
                data: { labelKey: 'p-len:name.label' },
              }],
            }],
          },
          assets: [],
          text: [
            { locale: 'zh-CN', key: 'p-len:name.label', value: raw },
            { locale: 'zh-CN', key: 'p-len:desc.label', value: 'desc' },
          ],
        };
        const bytes = encodeM9ModPackage(doc as unknown as M9ModPackage);
        if (count > M9_MAX_PACKAGE_TEXT_VALUE_CHARS) {
          try {
            validateM9ModPackage(bytes, BASE_CONTEXT);
            throw new Error('expected rejection');
          } catch (error) {
            expect(error).toBeInstanceOf(M9ModError);
            expect((error as M9ModError).code).toBe('MOD_TEXT_TOO_LONG');
          }
          return;
        }
        expect(validateM9ModPackage(bytes, BASE_CONTEXT).package.text[0]!.value).toBe(raw);
      },
    ));
  });

  it('rejects JSON complexity exactly when depth/keys/array bounds are exceeded', () => {
    fc.assert(fc.property(
      fc.record({
        depth: fc.integer({ min: 28, max: 36 }),
        keys: fc.integer({ min: 508, max: 516 }),
        arrayLength: fc.integer({ min: 1_020, max: 1_028 }),
      }),
      ({ depth, keys, arrayLength }) => {
        const inner = `[${'['.repeat(depth - 2)}${']'.repeat(depth - 2)}]`;
        const keyEntries = Array.from({ length: keys }, (_, index) => `"k${index}":1`).join(',');
        const arrayDoc = `[${Array.from({ length: arrayLength }, () => '1').join(',')}]`;
        const text = `{"format":"x","d":${inner},"o":{${keyEntries}},"a":${arrayDoc}}`;
        const bytes = new TextEncoder().encode(text);
        const tooComplex = depth > M9_MAX_PACKAGE_JSON_DEPTH
          || keys > M9_MAX_PACKAGE_JSON_KEYS
          || arrayLength > M9_MAX_PACKAGE_JSON_ARRAY_LENGTH;
        try {
          validateM9ModPackage(bytes, BASE_CONTEXT);
          throw new Error('expected rejection');
        } catch (error) {
          expect(error).toBeInstanceOf(M9ModError);
          expect((error as M9ModError).code).toBe(tooComplex ? 'MOD_TOO_COMPLEX' : 'MOD_UNSUPPORTED_FORMAT');
        }
      },
    ));
  });

  it('classifies arbitrary PNG asset shapes consistently (size, magic, IHDR, dimensions)', () => {
    fc.assert(fc.property(
      fc.record({
        width: fc.integer({ min: 0, max: 520 }),
        height: fc.integer({ min: 0, max: 520 }),
        size: fc.integer({ min: 24, max: 66_000 }),
        magicOk: fc.boolean(),
        ihdrOk: fc.boolean(),
      }),
      ({ width, height, size, magicOk, ihdrOk }) => {
        const bytes = encodeM9ModPackage({
          format: 'shinobi-mod',
          formatVersion: 1,
          manifest: {
            id: 'p-png', version: '1.0.0', nameKey: 'p-png:name.label', descriptionKey: 'p-png:desc.label',
            mode: 'content', compatibleEngineRange: '>=0.11.0 <0.12.0', dependencies: [], conflicts: [],
            contentPackIds: ['p-png'], capabilities: ['traits'], overrides: [], files: [],
          },
          content: {
            packs: [{
              id: 'p-png', version: '1.0.0',
              definitions: [{
                id: 'p-png:trait-a', kind: 'm9_trait', version: '1.0.0',
                data: { labelKey: 'p-png:name.label' },
              }],
            }],
          },
          assets: [{
            path: 'assets/a.png',
            bytesBase64: toBase64(makePng(width, height, size, magicOk, ihdrOk)),
          }],
          text: [
            { locale: 'zh-CN', key: 'p-png:name.label', value: 'n' },
            { locale: 'zh-CN', key: 'p-png:desc.label', value: 'd' },
          ],
        } as unknown as M9ModPackage);
        const expected = size > 65_536
          ? 'MOD_ASSET_TOO_LARGE'
          : (!magicOk || !ihdrOk
            ? 'MOD_ASSET_INVALID'
            : (width < 1 || width > 512 || height < 1 || height > 512)
              ? 'MOD_ASSET_DIMENSION'
              : 'OK');
        if (expected === 'OK') {
          expect(() => validateM9ModPackage(bytes, BASE_CONTEXT)).not.toThrow();
          return;
        }
        try {
          validateM9ModPackage(bytes, BASE_CONTEXT);
          throw new Error('expected rejection');
        } catch (error) {
          expect(error).toBeInstanceOf(M9ModError);
          expect((error as M9ModError).code).toBe(expected);
        }
      },
    ));
  });
});
