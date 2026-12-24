import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { hashCanonical } from '../../src/simulation/core/hash';
import { HASH_VERSION } from '../../src/simulation/core/hash';
import { formatSequenceId } from '../../src/simulation/core/ids';
import { createM7ContentRegistry } from '../../src/simulation/core/m7Content';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import {
  deriveM8ControllerId,
  deriveM8WorldId,
  hashM8WorldState,
  type M8WorldState,
} from '../../src/simulation/core/m8State';
import {
  M8_CONTENT_PACK_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_FORMAT_VERSION,
  M8_MAX_PORTABLE_DOCUMENT_BYTES,
  M8_MAX_PORTABLE_FILE_BYTES,
  M8_PORTABLE_HISTORY_FORMAT_VERSION,
  M8_SCHEMA_VERSION,
  m8EmittedEventSchema,
  type M8WorldUpgradedEvent,
} from '../../src/simulation/core/m8Types';
import { SAVE_FORMAT } from '../../src/persistence/archive';
import {
  M8ArchiveError,
  computeM8MigrationId,
  computeM8SourceHistoryDigest,
  createM8ByteGuard,
  createM8PortableArchive,
  createM8PortableHistoryV7,
  decodeM8PortableArchive,
  encodeM8PortableArchive,
  parseM8PortableArchive,
  type M8ArchiveErrorCode,
  type M8ParseM8Result,
  type M8PortableArchive,
  type M8PortableArchiveBranch,
  type M8PortableHistoryV7,
} from '../../src/persistence/m8Archive';

const M7_REGISTRY = createM7ContentRegistry();
const M8_MANIFEST = createM8ContentRegistry().manifest();

function buildBase(seed = 'm8-archive-property'): {
  readonly state: M8WorldState;
  readonly history: M8PortableHistoryV7;
  readonly archive: M8PortableArchive;
} {
  const m7 = createM7World({ seed, registry: M7_REGISTRY });
  const contentHash = M8_MANIFEST.hash;
  const origin = 'new' as const;
  const worldId = deriveM8WorldId({ contentHash, seed, origin });
  const controllerId = deriveM8ControllerId(worldId, seed);
  const prefixEvents = structuredClone(m7.events);
  const sourceHistoryDigest = computeM8SourceHistoryDigest(
    m7.archiveFloorSequence,
    m7.legacyEventsUnavailable,
    prefixEvents,
  );
  const migrationId = computeM8MigrationId(
    m7.worldId,
    m7.archiveFloorSequence,
    m7.legacyEventsUnavailable,
    sourceHistoryDigest,
    contentHash,
  );
  const markerSequence = m7.eventSequence + 1;
  const marker = m8EmittedEventSchema.parse({
    eventFormatVersion: M8_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex: m7.clock.monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m7.worldId,
      sourceEngineVersion: '0.9.0',
      sourceSchemaVersion: 9,
      sourceArchiveFloorSequence: m7.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m7.legacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M8_ENGINE_VERSION,
      targetSchemaVersion: M8_SCHEMA_VERSION,
      targetOrigin: origin,
      targetContentVersion: M8_CONTENT_PACK_VERSION,
      targetContentHash: contentHash,
      migrationId,
    },
  }) as unknown as M8WorldUpgradedEvent;
  const events = [...(prefixEvents as unknown[]), marker];
  const state = {
    ...structuredClone(m7),
    schemaVersion: M8_SCHEMA_VERSION,
    engineVersion: M8_ENGINE_VERSION,
    worldId,
    controllerId,
    origin,
    content: M8_MANIFEST,
    events,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: { ...m7.diagnostics, eventsDropped: markerSequence - events.length },
    currentMonthEventCount: events.filter((event) =>
      (event as unknown as { monthIndex: number }).monthIndex === m7.clock.monthIndex).length,
  } as unknown as M8WorldState;
  const history = createM8PortableHistoryV7({
    formatVersion: M8_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: m7.worldId,
    sourceArchiveFloorSequence: m7.archiveFloorSequence,
    sourceLegacyEventsUnavailable: m7.legacyEventsUnavailable,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: structuredClone(state.events),
  });
  const archive = createM8PortableArchive({
    state,
    objectiveHistory: history,
    branch: { branchId: 'main', label: 'main', parentBranchId: null, forkRevision: null },
    exportedAtEpochMs: 1_700_000_000_000,
  });
  return { state, history, archive };
}

const BASE = buildBase();

function asciiString(minLength: number, maxLength: number): fc.Arbitrary<string> {
  return fc.array(fc.integer({ min: 0x20, max: 0x7e }), { minLength, maxLength })
    .map((codes) => String.fromCharCode(...codes));
}

const branchArb: fc.Arbitrary<M8PortableArchiveBranch> = fc.record({
  branchId: fc.constantFrom('main', 'branch_0001', 'branch_0002'),
  label: asciiString(1, 40),
  derived: fc.boolean(),
  forkRevision: fc.integer({ min: 0, max: 1_000_000 }),
}).map(({ branchId, label, derived, forkRevision }) => {
  if (branchId === 'main') {
    return { branchId, label, parentBranchId: null, forkRevision: null };
  }
  return derived
    ? { branchId, label, parentBranchId: 'main', forkRevision }
    : { branchId, label, parentBranchId: null, forkRevision: null };
});

const metaArb = fc.record({
  branch: branchArb,
  exportedAtEpochMs: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
});

function plainDocument(archive: M8PortableArchive): Record<string, unknown> {
  return JSON.parse(JSON.stringify({ ...archive, compression: 'none' })) as Record<string, unknown>;
}

async function plainParse(doc: Record<string, unknown>): Promise<unknown> {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  const decoded = await decodeM8PortableArchive(bytes);
  return parseM8PortableArchive(decoded.text, { compression: decoded.compression });
}

describe('M8 portable archive round-trip properties (design §8.1, I-26, M8-P-16)', () => {
  it('encode -> decode -> parse preserves state hash, history checksum, events and metadata for generated archives', async () => {
    await fc.assert(fc.asyncProperty(metaArb, async (meta) => {
      const archive = createM8PortableArchive({
        state: BASE.state,
        objectiveHistory: BASE.history,
        branch: meta.branch,
        exportedAtEpochMs: meta.exportedAtEpochMs,
      });
      const bytes = await encodeM8PortableArchive(archive);
      expect(bytes[0]).toBe(0x1f);
      expect(bytes[1]).toBe(0x8b);
      const decoded = await decodeM8PortableArchive(bytes);
      expect(decoded.compression).toBe('gzip');
      const result = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
      expect(result.kind).toBe('m8');
      const parsed = (result as M8ParseM8Result).archive;
      expect(hashM8WorldState(parsed.state)).toBe(hashM8WorldState(BASE.state));
      expect(parsed.checksum).toBe(hashCanonical(BASE.state));
      expect(parsed.objectiveHistory.checksum).toBe(BASE.history.checksum);
      expect(parsed.objectiveHistory.events).toEqual(BASE.history.events);
      expect(parsed.branch).toEqual(meta.branch);
      expect(parsed.exportedAtEpochMs).toBe(meta.exportedAtEpochMs);
      // Repeated encodes decode to identical content (compressed bytes may vary).
      const again = await decodeM8PortableArchive(await encodeM8PortableArchive(archive));
      expect(again.text).toBe(decoded.text);
    }), { numRuns: 24 });

    const sampled = fc.sample(metaArb, 60);
    expect(sampled.some((meta) => meta.branch.branchId === 'main')).toBe(true);
    expect(sampled.some((meta) => meta.branch.branchId !== 'main')).toBe(true);
    expect(sampled.some((meta) => meta.branch.forkRevision === null)).toBe(true);
    expect(sampled.some((meta) => meta.branch.forkRevision !== null)).toBe(true);
  });

  it('decodes and parses generated plain v2 documents identically', async () => {
    await fc.assert(fc.asyncProperty(metaArb, async (meta) => {
      const archive = createM8PortableArchive({
        state: BASE.state,
        objectiveHistory: BASE.history,
        branch: meta.branch,
        exportedAtEpochMs: meta.exportedAtEpochMs,
      });
      const result = await plainParse(plainDocument(archive));
      expect((result as M8ParseM8Result).kind).toBe('m8');
      const parsed = result as M8ParseM8Result;
      expect(hashM8WorldState(parsed.archive.state)).toBe(hashM8WorldState(BASE.state));
      expect(parsed.archive.objectiveHistory.checksum).toBe(BASE.history.checksum);
      expect(parsed.archive.objectiveHistory.events).toEqual(BASE.history.events);
      expect(parsed.archive.branch).toEqual(meta.branch);
      expect(parsed.archive.compression).toBe('none');
    }), { numRuns: 24 });
  });
});

type TamperKind =
  | 'checksum'
  | 'state-revision'
  | 'history-payload'
  | 'history-drop'
  | 'history-checksum'
  | 'content-manifest'
  | 'engine'
  | 'schema-9'
  | 'schema-11'
  | 'state-shape';

const TAMPER_KINDS: readonly TamperKind[] = [
  'checksum', 'state-revision', 'history-payload', 'history-drop',
  'history-checksum', 'content-manifest', 'engine', 'schema-9', 'schema-11', 'state-shape',
];

function wrongHash(tag: string): string {
  const digest = hashCanonical({ tamper: tag }).slice('sha256:'.length);
  const flipped = (digest[0] === '0' ? '1' : '0') + digest.slice(1);
  return `sha256:${flipped}`;
}

function buildTamper(kind: TamperKind, salt: number): { doc: Record<string, unknown>; code: M8ArchiveErrorCode } {
  const doc = plainDocument(BASE.archive);
  const history = doc.objectiveHistory as Record<string, unknown>;
  const events = history.events as Array<Record<string, unknown>>;
  const state = doc.state as Record<string, unknown>;
  switch (kind) {
    case 'checksum':
      doc.checksum = wrongHash(`checksum-${salt}`);
      return { doc, code: 'IMPORT_CHECKSUM_MISMATCH' };
    case 'state-revision':
      state.revision = (state.revision as number) + 1 + (salt % 1_000);
      return { doc, code: 'IMPORT_CHECKSUM_MISMATCH' };
    case 'history-payload': {
      const victim = events.find((event) =>
        typeof event.payload === 'object' && event.payload !== null && !Array.isArray(event.payload))!;
      (victim.payload as Record<string, unknown>)[`tamper_${salt}`] = salt;
      return { doc, code: 'IMPORT_INVALID_ARCHIVE' };
    }
    case 'history-drop': {
      const index = salt % events.length;
      events.splice(index, 1);
      return { doc, code: 'IMPORT_INVALID_ARCHIVE' };
    }
    case 'history-checksum':
      history.checksum = wrongHash(`history-${salt}`);
      return { doc, code: 'IMPORT_INVALID_ARCHIVE' };
    case 'content-manifest':
      doc.contentManifestHash = wrongHash(`content-${salt}`);
      return { doc, code: 'IMPORT_INCOMPATIBLE' };
    case 'engine':
      doc.engineVersion = `0.11.${salt % 10}`;
      return { doc, code: 'IMPORT_INCOMPATIBLE' };
    case 'schema-9':
      state.schemaVersion = 9;
      return { doc, code: 'IMPORT_UNSUPPORTED_VERSION' };
    case 'schema-11':
      state.schemaVersion = 11;
      return { doc, code: 'IMPORT_UNSUPPORTED_VERSION' };
    case 'state-shape': {
      state.currentMonthEventCount = (state.currentMonthEventCount as number) + 1 + (salt % 5);
      doc.checksum = hashCanonical(state);
      return { doc, code: 'IMPORT_INVALID_ARCHIVE' };
    }
  }
}

describe('M8 tamper rejection property (design §8.2, M8-P-03)', () => {
  const tamperArb = fc.record({
    kind: fc.constantFrom(...TAMPER_KINDS),
    salt: fc.integer({ min: 0, max: 1_000_000 }),
  }).map(({ kind, salt }) => ({ kind, salt, ...buildTamper(kind, salt) }));

  it('every generated tamper class rejects with its explicit code', async () => {
    await fc.assert(fc.asyncProperty(tamperArb, async ({ kind, doc, code }) => {
      const outcome = await plainParse(doc).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(outcome, kind).toBeInstanceOf(M8ArchiveError);
      expect((outcome as M8ArchiveError).code, kind).toBe(code);
    }), { numRuns: 80 });

    const kinds = new Set(fc.sample(tamperArb, 200).map((sample) => sample.kind));
    for (const kind of TAMPER_KINDS) expect(kinds.has(kind), kind).toBe(true);
  });
});

describe('M8 codec cap properties (design §8.2, I-26)', () => {
  function chunksSummingTo(total: number, weights: readonly number[]): number[] {
    const sumWeights = weights.reduce((sum, weight) => sum + weight, 0);
    const sizes = weights.map((weight) => Math.floor((weight * total) / sumWeights));
    let assigned = sizes.reduce((sum, size) => sum + size, 0);
    let index = 0;
    while (assigned < total) {
      sizes[index % sizes.length]! += 1;
      assigned += 1;
      index += 1;
    }
    return sizes;
  }

  const partitionArb = fc.record({
    cap: fc.constantFrom(M8_MAX_PORTABLE_FILE_BYTES, M8_MAX_PORTABLE_DOCUMENT_BYTES),
    delta: fc.integer({ min: -2, max: 2 }),
    weights: fc.array(fc.integer({ min: 1, max: 1_000 }), { minLength: 1, maxLength: 8 }),
  }).map(({ cap, delta, weights }) => {
    const total = cap + delta;
    return { cap, total, chunks: chunksSummingTo(total, weights) };
  });

  it('arbitrary chunk streams accept up to the exact cap and reject the first byte over it', () => {
    fc.assert(fc.property(partitionArb, ({ cap, total, chunks }) => {
      const guard = createM8ByteGuard(cap, 'IMPORT_TOO_LARGE', 'document');
      let accepted = 0;
      let failure: M8ArchiveError | undefined;
      let failingChunk = 0;
      for (const chunk of chunks) {
        try {
          guard.add(chunk);
          accepted += chunk;
        } catch (error) {
          failure = error as M8ArchiveError;
          failingChunk = chunk;
          expect(accepted + chunk).toBeGreaterThan(cap);
          break;
        }
      }
      if (total > cap) {
        expect(failure).toBeInstanceOf(M8ArchiveError);
        expect(failure!.code).toBe('IMPORT_TOO_LARGE');
        expect(guard.totalBytes).toBe(accepted);
        expect(guard.totalBytes).toBeLessThanOrEqual(cap);
        expect(accepted + failingChunk).toBeGreaterThan(cap);
      } else {
        expect(failure).toBeUndefined();
        expect(guard.totalBytes).toBe(total);
      }
    }), { numRuns: 100 });
  });

  it('generated over-cap limits reject encode and decode without returning output', async () => {
    const compressed = await encodeM8PortableArchive(BASE.archive);
    const decoded = await decodeM8PortableArchive(compressed);
    const documentLength = new TextEncoder().encode(decoded.text).byteLength;
    expect(compressed.byteLength).toBeLessThanOrEqual(M8_MAX_PORTABLE_FILE_BYTES);
    expect(documentLength).toBeLessThanOrEqual(M8_MAX_PORTABLE_DOCUMENT_BYTES);
    const settle = async <T>(promise: Promise<T>): Promise<
      { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown }
    > => promise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: compressed.byteLength - 1 }),
      async (limit) => {
        const outcome = await settle(encodeM8PortableArchive(BASE.archive, { maxFileBytes: limit }));
        expect(outcome.ok).toBe(false);
        if (outcome.ok) return;
        expect(outcome.error).toBeInstanceOf(M8ArchiveError);
        expect((outcome.error as M8ArchiveError).code).toBe('EXPORT_TOO_LARGE');
      },
    ), { numRuns: 8 });

    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: documentLength - 1 }),
      async (limit) => {
        const outcome = await settle(encodeM8PortableArchive(BASE.archive, { maxDocumentBytes: limit }));
        expect(outcome.ok).toBe(false);
        if (outcome.ok) return;
        expect(outcome.error).toBeInstanceOf(M8ArchiveError);
        expect((outcome.error as M8ArchiveError).code).toBe('EXPORT_TOO_LARGE');
      },
    ), { numRuns: 8 });

    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: compressed.byteLength - 1 }),
      async (limit) => {
        const outcome = await settle(decodeM8PortableArchive(compressed, { maxFileBytes: limit }));
        expect(outcome.ok).toBe(false);
        if (outcome.ok) return;
        expect(outcome.error).toBeInstanceOf(M8ArchiveError);
        expect((outcome.error as M8ArchiveError).code).toBe('IMPORT_TOO_LARGE');
      },
    ), { numRuns: 8 });

    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: documentLength - 1 }),
      async (limit) => {
        const outcome = await settle(decodeM8PortableArchive(compressed, { maxDocumentBytes: limit }));
        expect(outcome.ok).toBe(false);
        if (outcome.ok) return;
        expect(outcome.error).toBeInstanceOf(M8ArchiveError);
        expect((outcome.error as M8ArchiveError).code).toBe('IMPORT_TOO_LARGE');
      },
    ), { numRuns: 8 });
  });
});

describe('M8 legacy route property (design §8.3, M8-P-08)', () => {
  const extraKeys = fc.dictionary(asciiString(1, 10), fc.jsonValue(), { maxKeys: 3 });

  it('routes any plain document with formatVersion 1 to legacy-m7 with identical text', () => {
    const docArb = fc.record({
      extra: extraKeys,
      engineVersion: asciiString(0, 20),
    }).map(({ extra, engineVersion }) => JSON.stringify({
      ...extra,
      format: SAVE_FORMAT,
      formatVersion: 1,
      engineVersion,
    }));
    fc.assert(fc.property(docArb, (text) => {
      const result = parseM8PortableArchive(text);
      expect(result.kind).toBe('legacy-m7');
      expect(result.kind === 'legacy-m7' ? result.text : '').toBe(text);
    }), { numRuns: 60 });
  });

  it('routes any plain document with engineVersion 0.9.0 to legacy-m7 with identical text', () => {
    const docArb = fc.record({
      extra: extraKeys,
      formatVersion: fc.integer({ min: 0, max: 5 }),
    }).map(({ extra, formatVersion }) => JSON.stringify({
      ...extra,
      format: SAVE_FORMAT,
      formatVersion,
      engineVersion: '0.9.0',
    }));
    fc.assert(fc.property(docArb, (text) => {
      const result = parseM8PortableArchive(text);
      expect(result.kind).toBe('legacy-m7');
      expect(result.kind === 'legacy-m7' ? result.text : '').toBe(text);
    }), { numRuns: 60 });
  });

  it('never routes a legacy document to legacy-m7 when the caller expects gzip', () => {
    const docArb = fc.record({
      extra: extraKeys,
      formatVersion: fc.constantFrom(1, 2, 3),
      engineVersion: fc.constantFrom('0.9.0', '0.10.0'),
    }).map(({ extra, formatVersion, engineVersion }) => JSON.stringify({
      ...extra,
      format: SAVE_FORMAT,
      formatVersion,
      engineVersion,
      compression: 'none',
    }));
    fc.assert(fc.property(docArb, (text) => {
      let caught: unknown;
      try {
        parseM8PortableArchive(text, { compression: 'gzip' });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(M8ArchiveError);
    }), { numRuns: 60 });
  });
});
