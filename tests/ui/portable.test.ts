import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import type { M9WorldState } from '../../src/simulation/core/m9Types';
import { M9_MAIN_BRANCH_ID, openM9SaveStore } from '../../src/persistence/m9Store';
import { decodeM9PortableArchive, parseM9PortableArchive } from '../../src/persistence/m9Archive';
import { M9EngineService } from '../../src/workers/m9EngineService';
import type { M9AdvanceCommand } from '../../src/workers/m9Protocol';
import { base64ToBytes, bytesToBase64 } from '../../src/workers/m8Protocol';
import {
  UI_SAVE_FORMAT,
  UI_SAVE_FORMAT_VERSION,
  UI_SAVE_MAX_LABEL_LENGTH,
  UI_SAVE_MAX_M6_PAYLOAD_BYTES,
  UI_SAVE_MAX_PAYLOAD_BYTES,
  UI_SAVE_MAX_TEXT_BYTES,
  UI_SAVE_SUPPORTED_ENGINES,
  parseUiSaveEnvelope,
  serializeUiSaveEnvelope,
} from '../../src/ui/adapters/portable';
import { createM9UiPort } from '../../src/ui/adapters/m9';

const NOW = () => 5_000;

function advanceCommand(actorId: string, expectedRevision: number, commandId: string, months = 1): M9AdvanceCommand {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  } as M9AdvanceCommand;
}

async function exportedWorld(seed = 'm10-ui-portable-1') {
  const factory = new IDBFactory();
  const store = openM9SaveStore({ indexedDB: factory, now: NOW });
  const service = new M9EngineService({ store, now: NOW });
  const created = await service.create(seed) as M9WorldState;
  const actor = created.politics.controlledCharacterId!;
  const advanced = await service.advance(advanceCommand(actor, created.revision, `cmd-portable-${seed}-1`, 1)) as {
    status: string;
    revision?: number;
  };
  expect(advanced.status).toBe('applied');
  const source = await service.readPresentationSource();
  expect(source.status).toBe('ok');
  if (source.status !== 'ok') throw new Error('expected ok source');
  const exported = await service.exportPortable(created.worldId, M9_MAIN_BRANCH_ID);
  return { factory, store, service, source, exported, worldId: created.worldId };
}

describe('shinobi-ui-save v1 envelope: strict serialize/parse and native round-trip', () => {
  it('round-trips a real M9 export through the envelope and a real native importer with equivalent state hash, history checksum and event bytes', { timeout: 120_000 }, async () => {
    const original = await exportedWorld();
    expect(UI_SAVE_FORMAT).toBe('shinobi-ui-save');
    expect(UI_SAVE_FORMAT_VERSION).toBe(1);
    expect(UI_SAVE_MAX_TEXT_BYTES).toBe(24 * 1024 * 1024);
    expect(UI_SAVE_MAX_PAYLOAD_BYTES).toBe(16 * 1024 * 1024);
    expect(UI_SAVE_MAX_LABEL_LENGTH).toBe(40);

    const nativeBytes = base64ToBytes(original.exported.base64);
    const text = serializeUiSaveEnvelope({
      engine: 'm9',
      label: '测试存档 1',
      sourceBranchLabel: '主线',
      payloadBytes: nativeBytes,
    });
    const parsedJson = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(parsedJson)).toEqual([
      'format',
      'formatVersion',
      'engine',
      'label',
      'sourceBranchLabel',
      'payloadEncoding',
      'payload',
    ]);
    expect(parsedJson.format).toBe('shinobi-ui-save');
    expect(parsedJson.formatVersion).toBe(1);
    expect(parsedJson.engine).toBe('m9');
    expect(parsedJson.payloadEncoding).toBe('base64');

    const parsed = parseUiSaveEnvelope(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.envelope).toEqual({
      format: 'shinobi-ui-save',
      formatVersion: 1,
      engine: 'm9',
      label: '测试存档 1',
      sourceBranchLabel: '主线',
      payloadEncoding: 'base64',
      payload: parsedJson.payload,
    });
    expect(bytesToBase64(parsed.payloadBytes)).toBe(original.exported.base64);

    // Native decode/parse of the decoded payload matches the original state/history.
    const decodedNativeText = await decodeM9PortableArchive(parsed.payloadBytes);
    const nativeArchive = parseM9PortableArchive(decodedNativeText.text);
    expect(hashM9WorldState(nativeArchive.state)).toBe(hashM9WorldState(original.source.state));
    expect(canonicalJson(nativeArchive.objectiveHistory.events)).toBe(
      canonicalJson(original.source.history),
    );
    expect(nativeArchive.objectiveHistory.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);

    // Real native importer into a fresh store reproduces the same state/history.
    const importedStore = openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW });
    const importer = new M9EngineService({ store: importedStore, now: NOW });
    const importedState = await importer.importPortable(bytesToBase64(parsed.payloadBytes)) as M9WorldState;
    const importedSource = await importer.readPresentationSource();
    expect(importedSource.status).toBe('ok');
    if (importedSource.status !== 'ok') throw new Error('expected ok imported source');
    expect(importedState.worldId).toBe(original.worldId);
    expect(hashM9WorldState(importedSource.state)).toBe(hashM9WorldState(original.source.state));
    expect(canonicalJson(importedSource.history)).toBe(canonicalJson(original.source.history));
    expect(hashM9WorldState(importedSource.state)).toBe(
      hashM9WorldState(nativeArchive.state),
    );
    expect(canonicalJson(nativeArchive.objectiveHistory.events)).toBe(canonicalJson(importedSource.history));
    original.store.close();
    importedStore.close();
  });

  it('rejects legacy bare native archives and never treats them as UI envelopes', { timeout: 120_000 }, async () => {
    const original = await exportedWorld('m10-ui-portable-legacy');
    const decoded = await decodeM9PortableArchive(base64ToBytes(original.exported.base64));
    const bare = parseUiSaveEnvelope(decoded.text);
    expect(bare.ok).toBe(false);
    if (bare.ok) throw new Error('expected legacy rejection');
    expect(['LEGACY_ARCHIVE_REJECTED', 'UNKNOWN_FORMAT']).toContain(bare.code);

    const fakeLegacy = parseUiSaveEnvelope(JSON.stringify({
      format: 'shinobi-chronicles-save',
      formatVersion: 2,
      state: {},
    }));
    expect(fakeLegacy.ok).toBe(false);
    if (fakeLegacy.ok) throw new Error('expected legacy rejection');
    expect(fakeLegacy.code).toBe('LEGACY_ARCHIVE_REJECTED');
    original.store.close();
  });

  it('rejects malformed, truncated, tampered, unknown-field, unknown-version, wrong-engine and oversized envelopes fail-closed', () => {
    const payloadBytes = new TextEncoder().encode('{"format":"x"}');
    const valid = serializeUiSaveEnvelope({
      engine: 'm9',
      label: '合法存档',
      sourceBranchLabel: '主线',
      payloadBytes,
    });
    const validObject = JSON.parse(valid) as Record<string, unknown>;

    const cases: Array<[string, string, string]> = [
      ['empty', '', 'INVALID_JSON'],
      ['whitespace', '   \n\t ', 'INVALID_JSON'],
      ['truncated json', valid.slice(0, Math.floor(valid.length / 2)), 'INVALID_JSON'],
      ['array root', '[]', 'UNKNOWN_FORMAT'],
      ['null root', 'null', 'UNKNOWN_FORMAT'],
      ['unknown format', JSON.stringify({ ...validObject, format: 'other-save' }), 'UNKNOWN_FORMAT'],
      ['unknown version', JSON.stringify({ ...validObject, formatVersion: 2 }), 'UNSUPPORTED_VERSION'],
      ['string version', JSON.stringify({ ...validObject, formatVersion: '1' }), 'UNSUPPORTED_VERSION'],
      ['wrong engine m5', JSON.stringify({ ...validObject, engine: 'm5' }), 'UNSUPPORTED_ENGINE'],
      ['wrong engine m7', JSON.stringify({ ...validObject, engine: 'm7' }), 'UNSUPPORTED_ENGINE'],
      ['unknown field', JSON.stringify({ ...validObject, extra: true }), 'UNKNOWN_FIELD'],
      ['nested injection', JSON.stringify({ ...validObject, ['__proto__']: { polluted: true } }), 'UNKNOWN_FIELD'],
      ['missing field', JSON.stringify((({ payload: _p, ...rest }) => rest)(validObject)), 'MISSING_FIELD'],
      ['bad encoding', JSON.stringify({ ...validObject, payloadEncoding: 'gzip' }), 'INVALID_PAYLOAD_ENCODING'],
      ['empty payload', JSON.stringify({ ...validObject, payload: '' }), 'INVALID_BASE64'],
      ['bad base64 chars', JSON.stringify({ ...validObject, payload: '!!!!' }), 'INVALID_BASE64'],
      ['bad base64 padding', JSON.stringify({ ...validObject, payload: 'AAAAA' }), 'INVALID_BASE64'],
      ['tampered payload char', JSON.stringify({ ...validObject, payload: `${String(validObject.payload).slice(0, 4)}!${String(validObject.payload).slice(5)}` }), 'INVALID_BASE64'],
      ['empty label', JSON.stringify({ ...validObject, label: '' }), 'INVALID_LABEL'],
      ['whitespace label', JSON.stringify({ ...validObject, label: '   ' }), 'INVALID_LABEL'],
      ['long label', JSON.stringify({ ...validObject, label: 'x'.repeat(41) }), 'INVALID_LABEL'],
      ['long sourceBranchLabel', JSON.stringify({ ...validObject, sourceBranchLabel: 'x'.repeat(41) }), 'INVALID_LABEL'],
      ['non-string label', JSON.stringify({ ...validObject, label: 12 }), 'INVALID_LABEL'],
    ];
    for (const [name, text, expectedCode] of cases) {
      const result = parseUiSaveEnvelope(text);
      expect(result.ok, `${name} should fail closed`).toBe(false);
      if (result.ok) continue;
      expect(result.code, `${name} code`).toBe(expectedCode);
    }

    // Over 24 MiB text is rejected before JSON parsing.
    const oversize = `${valid}${' '.repeat(UI_SAVE_MAX_TEXT_BYTES + 1 - valid.length)}`;
    const oversizeResult = parseUiSaveEnvelope(oversize);
    expect(oversizeResult.ok).toBe(false);
    if (oversizeResult.ok) throw new Error('expected oversize rejection');
    expect(oversizeResult.code).toBe('TEXT_TOO_LARGE');

    // Decoded payload over the M9 16 MiB file limit is rejected before native decode.
    const oversizedPayload = parseUiSaveEnvelope(JSON.stringify({
      format: 'shinobi-ui-save',
      formatVersion: 1,
      engine: 'm9',
      label: '大档',
      sourceBranchLabel: '主线',
      payloadEncoding: 'base64',
      payload: 'A'.repeat(Math.ceil((UI_SAVE_MAX_PAYLOAD_BYTES + 3) / 3) * 4),
    }));
    expect(oversizedPayload.ok).toBe(false);
    if (oversizedPayload.ok) throw new Error('expected payload rejection');
    expect(oversizedPayload.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('fast-check: arbitrary mutations of a valid envelope always fail closed without throwing', () => {
    const payloadBytes = new TextEncoder().encode('{"hello":"world"}');
    const valid = serializeUiSaveEnvelope({
      engine: 'm9',
      label: '属性测试',
      sourceBranchLabel: '主线',
      payloadBytes,
    });
    const validObject = JSON.parse(valid) as Record<string, unknown>;

    fc.assert(
      fc.property(
        fc.oneof(
          // Arbitrary text must never parse as a valid envelope and never throw.
          fc.string({ maxLength: 80 }).map((text) => ({ text, expectCode: null as string | null })),
          // Truncation at any index must fail.
          fc.integer({ min: 0, max: valid.length - 1 }).map((cut) => ({
            text: valid.slice(0, cut),
            expectCode: null,
          })),
          // Unknown field injection must fail.
          fc.string({ minLength: 1, maxLength: 30 }).map((key) => ({
            text: JSON.stringify({ ...validObject, [key]: 'x' }),
            expectCode: 'UNKNOWN_FIELD',
          })),
          // Bad version values must fail as unsupported versions.
          fc.oneof(
            fc.integer({ min: 2, max: 99 }),
            fc.string({ minLength: 1, maxLength: 8 }),
            fc.constant(null),
          ).map((version) => ({
            text: JSON.stringify({ ...validObject, formatVersion: version }),
            expectCode: 'UNSUPPORTED_VERSION',
          })),
          // Bad engines must fail as unsupported engines (M9 and M6 are the offered engines).
          fc.constantFrom('m5', 'm10', 'm1', '', 'M9', 'm7').map((engine) => ({
            text: JSON.stringify({ ...validObject, engine }),
            expectCode: 'UNSUPPORTED_ENGINE',
          })),
          // Corrupted payload strings must fail base64 validation.
          fc.string({ minLength: 1, maxLength: 40 }).map((payload) => ({
            text: JSON.stringify({ ...validObject, payload }),
            expectCode: 'INVALID_BASE64',
          })),
        ),
        ({ text, expectCode }) => {
          const result = parseUiSaveEnvelope(text);
          if (result.ok) return false;
          if (expectCode !== null) return result.code === expectCode;
          return true;
        },
      ),
      { numRuns: 60, seed: 20261226 },
    );
  });

  it('fast-check: invalid import envelopes fail closed with zero native writes', async () => {
    // A spy-backed port: native client import must never be called for a malformed envelope.
    let importCalls = 0;
    const fakeClient = {
      create: async () => ({ ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const }),
      load: async () => ({ ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const }),
      save: async () => ({ ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const }),
      advance: async () => ({ ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const }),
      cancel: async () => ({ ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const }),
      command: async () => ({ ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const }),
      exportPortable: async () => ({ ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const }),
      importPortable: async () => {
        importCalls += 1;
        return { ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const };
      },
      read: async () => ({ ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const }),
      dispose: () => undefined,
    };
    const port = createM9UiPort({
      client: fakeClient as never,
      catalog: {
        list: async () => [],
        register: async (entry: never) => entry,
        remove: async () => undefined,
        close: () => undefined,
      },
      worldLock: { acquire: async () => 'owned', release: () => undefined },
    });

    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.string({ maxLength: 60 }),
          fc.constantFrom('{}', '[]', 'null', '{"format":"shinobi-ui-save"}', '{"format":"shinobi-chronicles-save"}'),
        ),
        async (text) => {
          const preflight = await port.preflightImport(text);
          expect(preflight.ok).toBe(false);
          const imported = await port.importWorld(text);
          expect(imported.ok).toBe(false);
          return importCalls === 0;
        },
      ),
      { numRuns: 25, seed: 20261226 },
    );
  });

  it('serialize rejects invalid inputs (wrong engine, labels, oversize payload)', () => {
    expect(() => serializeUiSaveEnvelope({
      engine: 'm5' as never,
      label: 'x',
      sourceBranchLabel: '主线',
      payloadBytes: new Uint8Array([1]),
    })).toThrow();
    expect(() => serializeUiSaveEnvelope({
      engine: 'm9',
      label: '',
      sourceBranchLabel: '主线',
      payloadBytes: new Uint8Array([1]),
    })).toThrow();
    expect(() => serializeUiSaveEnvelope({
      engine: 'm9',
      label: 'x'.repeat(41),
      sourceBranchLabel: '主线',
      payloadBytes: new Uint8Array([1]),
    })).toThrow();
    expect(() => serializeUiSaveEnvelope({
      engine: 'm9',
      label: 'x',
      sourceBranchLabel: '主线',
      payloadBytes: new Uint8Array(UI_SAVE_MAX_PAYLOAD_BYTES + 1),
    })).toThrow();
  });
});

describe('M11 A13 portable: M6 envelope 8 MiB bound, M5 rejection and write boundary', () => {
  function envelopeFor(
    engine: string,
    payload: string,
    label = '测试',
  ): string {
    return JSON.stringify({
      format: 'shinobi-ui-save',
      formatVersion: 1,
      engine,
      label,
      sourceBranchLabel: '主线',
      payloadEncoding: 'base64',
      payload,
    });
  }

  it('keeps the original M9 16 MiB and M6 8 MiB bounds, adds m6 and rejects m5 with a legacy-entry hint', () => {
    expect(UI_SAVE_MAX_PAYLOAD_BYTES).toBe(16 * 1024 * 1024);
    expect(UI_SAVE_MAX_M6_PAYLOAD_BYTES).toBe(8 * 1024 * 1024);
    expect(UI_SAVE_SUPPORTED_ENGINES).toEqual(['m9', 'm6']);

    const payloadBytes = new TextEncoder().encode('{"format":"m6"}');
    const m6Text = serializeUiSaveEnvelope({
      engine: 'm6',
      label: '天下',
      sourceBranchLabel: '主线',
      payloadBytes,
    });
    const parsedM6 = parseUiSaveEnvelope(m6Text);
    expect(parsedM6.ok).toBe(true);
    if (!parsedM6.ok) throw new Error(parsedM6.message);
    expect(parsedM6.envelope.engine).toBe('m6');
    expect(bytesToBase64(parsedM6.payloadBytes)).toBe(bytesToBase64(payloadBytes));

    const m5 = parseUiSaveEnvelope(envelopeFor('m5', 'AQU='));
    expect(m5.ok).toBe(false);
    if (m5.ok) throw new Error('expected m5 rejection');
    expect(m5.code).toBe('UNSUPPORTED_ENGINE');
    expect(m5.message).toContain('旧入口');

    // M6 envelope over the 8 MiB native bound is rejected before native decode.
    expect(() => serializeUiSaveEnvelope({
      engine: 'm6',
      label: '超限',
      sourceBranchLabel: '主线',
      payloadBytes: new Uint8Array(UI_SAVE_MAX_M6_PAYLOAD_BYTES + 1),
    })).toThrow(/上限/);
    const oversizedM6 = parseUiSaveEnvelope(envelopeFor(
      'm6',
      'A'.repeat(Math.ceil((UI_SAVE_MAX_M6_PAYLOAD_BYTES + 3) / 3) * 4),
    ));
    expect(oversizedM6.ok).toBe(false);
    if (oversizedM6.ok) throw new Error('expected m6 payload rejection');
    expect(oversizedM6.code).toBe('PAYLOAD_TOO_LARGE');

    // The M9 limit is not tightened by adding M6.
    const m9AtSixteen = parseUiSaveEnvelope(
      envelopeFor('m9', 'AAAA'),
      { maxPayloadBytes: UI_SAVE_MAX_PAYLOAD_BYTES },
    );
    expect(m9AtSixteen.ok).toBe(true);
  });

  it('fast-check A13: arbitrary engine/label/payload envelopes either round-trip or fail closed by engine bound without writing', () => {
    const engineArb = fc.constantFrom('m9', 'm6', 'm5', 'm7', '');
    const payloadArb = fc.uint8Array({ minLength: 1, maxLength: 32 });
    fc.assert(
      fc.property(
        engineArb,
        payloadArb,
        fc.string({ maxLength: 40 }),
        (engine, payloadBytes, label) => {
          const maxFor = engine === 'm6' ? UI_SAVE_MAX_M6_PAYLOAD_BYTES : UI_SAVE_MAX_PAYLOAD_BYTES;
          if (engine !== 'm9' && engine !== 'm6') {
            const result = parseUiSaveEnvelope(envelopeFor(engine, bytesToBase64(payloadBytes), label || '标签'));
            return !result.ok && result.code === 'UNSUPPORTED_ENGINE'
              && (engine !== 'm5' || result.message.includes('旧入口'));
          }
          const trimmed = label.trim();
          if (trimmed.length === 0 || trimmed.length > 40) {
            // Invalid labels fail closed before payload handling.
            const result = parseUiSaveEnvelope(envelopeFor(engine, bytesToBase64(payloadBytes), label));
            return !result.ok && result.code === 'INVALID_LABEL';
          }
          const text = serializeUiSaveEnvelope({
            engine,
            label: trimmed,
            sourceBranchLabel: '主线',
            payloadBytes,
          });
          void text;
          const parsed = parseUiSaveEnvelope(text, { maxPayloadBytes: maxFor });
          if (!parsed.ok) return false;
          return parsed.envelope.engine === engine
            && bytesToBase64(parsed.payloadBytes) === bytesToBase64(payloadBytes)
            && parsed.payloadBytes.byteLength <= maxFor;
        },
      ),
      { numRuns: 60, seed: 20261229 },
    );
  });
});
