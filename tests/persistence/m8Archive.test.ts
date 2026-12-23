import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { HASH_VERSION, hashCanonical } from '../../src/simulation/core/hash';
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
  M8_DURABLE_FORMAT_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_FORMAT_VERSION,
  M8_MAX_PORTABLE_DOCUMENT_BYTES,
  M8_MAX_PORTABLE_FILE_BYTES,
  M8_PORTABLE_HISTORY_FORMAT_VERSION,
  M8_PORTABLE_OUTER_FORMAT_VERSION,
  M8_SCHEMA_VERSION,
  m8EmittedEventSchema,
  type M8BudgetClass,
} from '../../src/simulation/core/m8Types';
import { parseM7PortableArchive } from '../../src/persistence/m7Archive';
import { SAVE_FORMAT, ArchiveError } from '../../src/persistence/archive';
import {
  M8ArchiveError,
  computeM8MigrationId,
  computeM8SourceHistoryDigest,
  createM8ByteGuard,
  createM8DurableHeaderV7,
  createM8PortableArchive,
  createM8PortableHistoryV7,
  decodeM8PortableArchive,
  encodeM8PortableArchive,
  m8DurableHeaderChecksum,
  m8PortableArchiveContents,
  m8PortableFileName,
  m8PortableHistoryChecksum,
  parseM8PortableArchive,
  validateM8ArchiveState,
  validateM8DurableHeaderV7,
  validateM8PortableHistoryV7,
  type M8ArchiveCodecOptions,
  type M8ArchiveErrorCode,
  type M8ArchiveValidationOptions,
  type M8ByteGuard,
  type M8DecodedPortableArchive,
  type M8DurableHeaderV7,
  type M8ParseLegacyResult,
  type M8ParseM8Result,
  type M8PortableArchive,
  type M8PortableArchiveBranch,
  type M8PortableArchiveContents,
  type M8PortableArchiveParts,
  type M8PortableCompression,
  type M8PortableHistoryChecksumBody,
  type M8PortableHistoryV7,
  type M8PortableParseResult,
  type M8WorldUpgradedEvent,
} from '../../src/persistence/m8Archive';

const ROOT = process.cwd();
const M7_REGISTRY = createM7ContentRegistry();
const M8_MANIFEST = createM8ContentRegistry().manifest();
const DEFAULT_BRANCH: M8PortableArchiveBranch = {
  branchId: 'main',
  label: '主线',
  parentBranchId: null,
  forkRevision: null,
};

type M8State = M8WorldState;

interface BuiltFixture {
  readonly m7WorldId: string;
  readonly state: M8State;
  readonly history: M8PortableHistoryV7;
  readonly archive: M8PortableArchive;
  readonly marker: M8WorldUpgradedEvent;
}

function buildFixture(seed = 'm8-archive-fixture', exportedAtEpochMs = 1_700_000_000_000): BuiltFixture {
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
  } as unknown as M8State;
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
    branch: DEFAULT_BRANCH,
    exportedAtEpochMs,
  });
  return { m7WorldId: m7.worldId, state, history, archive, marker };
}

function buildHeader(
  fixture: BuiltFixture,
  overrides: Partial<Omit<M8DurableHeaderV7, 'checksum'>> = {},
  branch: M8PortableArchiveBranch = DEFAULT_BRANCH,
): M8DurableHeaderV7 {
  const budgetCounts = Object.fromEntries(
    M8_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M8BudgetClass, number>;
  for (const raw of fixture.state.events as unknown as Array<{ monthIndex: number; budgetClass?: unknown }>) {
    if (raw.monthIndex !== fixture.state.clock.monthIndex) continue;
    if (typeof raw.budgetClass === 'string'
      && (M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(raw.budgetClass)) {
      budgetCounts[raw.budgetClass as M8BudgetClass] += 1;
    }
  }
  const history = fixture.history;
  return createM8DurableHeaderV7({
    worldId: fixture.state.worldId,
    formatVersion: M8_DURABLE_FORMAT_VERSION,
    engineVersion: M8_ENGINE_VERSION,
    schemaVersion: M8_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: fixture.state.seed,
    revision: fixture.state.revision,
    origin: fixture.state.origin,
    contentVersion: M8_CONTENT_PACK_VERSION,
    contentHash: fixture.state.content.hash,
    sourceWorldId: history.sourceWorldId,
    sourceArchiveFloorSequence: history.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: history.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: history.sourceHistoryDigest,
    migrationId: history.migrationId,
    worldUpgradedEventId: history.worldUpgradedEventId,
    worldUpgradedSequence: history.worldUpgradedSequence,
    archiveFloorSequence: history.archiveFloorSequence,
    headSequence: history.headSequence,
    legacyEventsUnavailable: history.legacyEventsUnavailable,
    contractFactsStartSequence: history.contractFactsStartSequence,
    currentMonthIndex: fixture.state.clock.monthIndex,
    currentMonthEventCount: fixture.state.currentMonthEventCount,
    currentMonthBirthCount: fixture.state.currentMonthBirthCount,
    currentMonthCommandExecutionIds: [...fixture.state.currentMonthCommandExecutionIds],
    currentMonthCombatEncounterCount: fixture.state.currentMonthCombatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: budgetCounts,
    branchId: branch.branchId,
    parentBranchId: branch.parentBranchId,
    forkRevision: branch.forkRevision,
    ...overrides,
  });
}

function syncError(fn: () => unknown): M8ArchiveError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(M8ArchiveError);
    return error as M8ArchiveError;
  }
  throw new Error('expected M8ArchiveError but no error was thrown');
}

async function asyncError(promise: Promise<unknown>): Promise<M8ArchiveError> {
  const outcome = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(outcome).toBeInstanceOf(M8ArchiveError);
  return outcome as M8ArchiveError;
}

async function expectAsyncCode(promise: Promise<unknown>, code: M8ArchiveErrorCode): Promise<void> {
  const error = await asyncError(promise);
  expect(error.code).toBe(code);
}

async function gzipRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const stream = source.pipeThrough(
    new CompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
  );
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value !== undefined) chunks.push(value);
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/** JSON deep clone of the archive document with a plain `compression: 'none'` field. */
function plainDocument(archive: M8PortableArchive): Record<string, unknown> {
  return JSON.parse(JSON.stringify({ ...archive, compression: 'none' })) as Record<string, unknown>;
}

function documentHistory(doc: Record<string, unknown>): Record<string, unknown> {
  return doc.objectiveHistory as Record<string, unknown>;
}

function recomputeHistoryChecksum(history: Record<string, unknown>): void {
  const body: Record<string, unknown> = { ...history };
  delete body.checksum;
  history.checksum = hashCanonical(body);
}

function recomputeStateChecksum(doc: Record<string, unknown>): void {
  doc.checksum = hashCanonical(doc.state);
}

async function plainRoundTrip(doc: Record<string, unknown>): Promise<M8PortableParseResult> {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  const decoded: M8DecodedPortableArchive = await decodeM8PortableArchive(bytes);
  return parseM8PortableArchive(decoded.text, { compression: decoded.compression });
}

async function expectDocumentCode(doc: Record<string, unknown>, code: M8ArchiveErrorCode): Promise<void> {
  await expectAsyncCode(plainRoundTrip(doc), code);
}

const FIXTURE = buildFixture();
const ARCHIVE = FIXTURE.archive;

describe('M8 portable contract constants and construction (design §2.1, §8.1)', () => {
  it('stamps the frozen v2 envelope, history v7 and state identity from C1 constants', () => {
    expect(M8_PORTABLE_OUTER_FORMAT_VERSION).toBe(2);
    expect(M8_PORTABLE_HISTORY_FORMAT_VERSION).toBe(7);
    expect(M8_DURABLE_FORMAT_VERSION).toBe(7);
    expect(ARCHIVE.format).toBe(SAVE_FORMAT);
    expect(ARCHIVE.formatVersion).toBe(2);
    const createdCompression: M8PortableCompression = ARCHIVE.compression;
    expect(createdCompression).toBe('none');
    expect(ARCHIVE.hashAlgorithm).toBe(HASH_VERSION);
    expect(ARCHIVE.engineVersion).toBe('0.10.0');
    expect(ARCHIVE.contentManifestHash).toBe(FIXTURE.state.content.hash);
    expect(ARCHIVE.checksum).toBe(hashCanonical(FIXTURE.state));
    expect(ARCHIVE.checksum).toBe(hashM8WorldState(FIXTURE.state));
    expect(ARCHIVE.exportedAtEpochMs).toBe(1_700_000_000_000);
    expect(ARCHIVE.branch).toEqual(DEFAULT_BRANCH);
    expect(ARCHIVE.objectiveHistory.formatVersion).toBe(7);
    expect(ARCHIVE.objectiveHistory.checksum).toBe(FIXTURE.history.checksum);
    expect(ARCHIVE.objectiveHistory.migrationId).toBe(
      computeM8MigrationId(
        FIXTURE.m7WorldId,
        ARCHIVE.objectiveHistory.sourceArchiveFloorSequence,
        ARCHIVE.objectiveHistory.sourceLegacyEventsUnavailable,
        ARCHIVE.objectiveHistory.sourceHistoryDigest,
        M8_MANIFEST.hash,
      ),
    );
    expect(ARCHIVE.objectiveHistory.sourceHistoryDigest).toBe(
      computeM8SourceHistoryDigest(
        ARCHIVE.objectiveHistory.sourceArchiveFloorSequence,
        ARCHIVE.objectiveHistory.sourceLegacyEventsUnavailable,
        ARCHIVE.objectiveHistory.events.slice(0, -1),
      ),
    );
    const stateKeys = Object.keys(FIXTURE.state).sort();
    expect(stateKeys).not.toContain('branchId');
    expect(stateKeys).not.toContain('legends');
  });

  it('exposes the validated contents triple and clones creation inputs', () => {
    const parts: M8PortableArchiveParts = {
      state: FIXTURE.state,
      objectiveHistory: FIXTURE.history,
      branch: DEFAULT_BRANCH,
      exportedAtEpochMs: 42,
      compression: 'none',
    };
    const created = createM8PortableArchive(parts);
    const contents: M8PortableArchiveContents = m8PortableArchiveContents(created);
    expect(contents.state).toEqual(FIXTURE.state);
    expect(contents.history).toEqual(FIXTURE.history);
    expect(contents.objectiveEvents).toEqual(FIXTURE.history.events);
    expect(contents.objectiveEvents).toBe(contents.history.events);
    expect(created.state).not.toBe(parts.state);
    expect(created.objectiveHistory).not.toBe(parts.objectiveHistory);
    expect(created.exportedAtEpochMs).toBe(42);
  });

  it('rejects malformed creation parts before producing an archive', () => {
    expect(() => createM8PortableArchive({
      state: FIXTURE.state,
      objectiveHistory: FIXTURE.history,
      branch: DEFAULT_BRANCH,
      exportedAtEpochMs: -1,
    })).toThrow(RangeError);
    expect(() => createM8PortableArchive({
      state: FIXTURE.state,
      objectiveHistory: FIXTURE.history,
      branch: { ...DEFAULT_BRANCH, label: '' },
      exportedAtEpochMs: 0,
    })).toThrow(M8ArchiveError);
    expect(syncError(() => createM8PortableArchive({
      state: FIXTURE.state,
      objectiveHistory: FIXTURE.history,
      branch: { branchId: 'main', label: '主线', parentBranchId: 'parent', forkRevision: 1 },
      exportedAtEpochMs: 0,
    })).code).toBe('IMPORT_INVALID_FORMAT');
    expect(syncError(() => createM8PortableArchive({
      state: FIXTURE.state,
      objectiveHistory: FIXTURE.history,
      branch: { branchId: 'derived', label: '支线', parentBranchId: 'main', forkRevision: null },
      exportedAtEpochMs: 0,
    })).code).toBe('IMPORT_INVALID_FORMAT');
  });
});

describe('M8 gzip and plain v2 round trip (design §8.1, I-26)', () => {
  it('encodes gzip with 1f 8b magic and round-trips hash, history checksum and events', async () => {
    const bytes = await encodeM8PortableArchive(ARCHIVE);
    expect(bytes[0]).toBe(0x1f);
    expect(bytes[1]).toBe(0x8b);
    expect(bytes.byteLength).toBeLessThan(ARCHIVE.state.events.length * 10_000);
    const decoded = await decodeM8PortableArchive(bytes);
    expect(decoded.compression).toBe('gzip');
    const document = JSON.parse(decoded.text) as { compression: string };
    expect(document.compression).toBe('gzip');
    const result = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
    expect(result.kind).toBe('m8');
    const parsed = result as M8ParseM8Result;
    expect(hashM8WorldState(parsed.archive.state)).toBe(hashM8WorldState(FIXTURE.state));
    expect(parsed.archive.checksum).toBe(hashCanonical(FIXTURE.state));
    expect(parsed.archive.objectiveHistory.checksum).toBe(FIXTURE.history.checksum);
    expect(parsed.archive.objectiveHistory.events).toEqual(FIXTURE.history.events);
    expect(parsed.archive.objectiveHistory.events).toHaveLength(FIXTURE.history.events.length);
    expect(new Set(parsed.archive.objectiveHistory.events.map((event) => event.sequence)).size)
      .toBe(FIXTURE.history.events.length);
    expect(parsed.archive.state).toEqual(FIXTURE.state);
    expect(parsed.archive.branch).toEqual(DEFAULT_BRANCH);
    expect(parsed.archive.compression).toBe('gzip');
    expect(parsed.archive.exportedAtEpochMs).toBe(ARCHIVE.exportedAtEpochMs);
  });

  it('keeps equal decoded content across repeated encodes (compressed bytes may differ)', async () => {
    const first = await encodeM8PortableArchive(ARCHIVE);
    const second = await encodeM8PortableArchive(ARCHIVE);
    const firstDecoded = await decodeM8PortableArchive(first);
    const secondDecoded = await decodeM8PortableArchive(second);
    expect(firstDecoded.text).toBe(secondDecoded.text);
    const firstParsed = parseM8PortableArchive(firstDecoded.text, { compression: firstDecoded.compression });
    const secondParsed = parseM8PortableArchive(secondDecoded.text, { compression: secondDecoded.compression });
    expect(firstParsed.kind).toBe('m8');
    expect(secondParsed.kind).toBe('m8');
    const a = (firstParsed as M8ParseM8Result).archive;
    const b = (secondParsed as M8ParseM8Result).archive;
    expect(hashM8WorldState(a.state)).toBe(hashM8WorldState(b.state));
    expect(a.objectiveHistory.checksum).toBe(b.objectiveHistory.checksum);
    expect(a.objectiveHistory.events).toEqual(b.objectiveHistory.events);
  });

  it('round-trips the plain v2 document with compression none', async () => {
    const doc = plainDocument(ARCHIVE);
    const bytes = new TextEncoder().encode(JSON.stringify(doc));
    const decoded: M8DecodedPortableArchive = await decodeM8PortableArchive(bytes);
    expect(decoded.compression).toBe('none');
    expect(bytes[0]).not.toBe(0x1f);
    const result = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
    expect(result.kind).toBe('m8');
    const parsed = result as M8ParseM8Result;
    expect(hashM8WorldState(parsed.archive.state)).toBe(hashM8WorldState(FIXTURE.state));
    expect(parsed.archive.objectiveHistory.checksum).toBe(FIXTURE.history.checksum);
    expect(parsed.archive.objectiveHistory.events).toEqual(FIXTURE.history.events);
    expect(parsed.archive.compression).toBe('none');
  });

  it('falls back to compression none when CompressionStream is unavailable', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'CompressionStream');
    expect(typeof CompressionStream).toBe('function');
    (globalThis as unknown as Record<string, unknown>).CompressionStream = undefined;
    try {
      expect(typeof CompressionStream).toBe('undefined');
      const bytes = await encodeM8PortableArchive(ARCHIVE);
      expect(bytes[0]).not.toBe(0x1f);
      const document = JSON.parse(new TextDecoder().decode(bytes)) as { compression: string };
      expect(document.compression).toBe('none');
      const decoded = await decodeM8PortableArchive(bytes);
      expect(decoded.compression).toBe('none');
      const result = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
      expect(result.kind).toBe('m8');
      const parsed = result as M8ParseM8Result;
      expect(hashM8WorldState(parsed.archive.state)).toBe(hashM8WorldState(FIXTURE.state));
      expect(parsed.archive.objectiveHistory.events).toEqual(FIXTURE.history.events);
    } finally {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, 'CompressionStream');
      else Object.defineProperty(globalThis, 'CompressionStream', descriptor);
    }
    expect(typeof CompressionStream).toBe('function');
  });

  it('suggests sanitized, bounded portable file names', () => {
    expect(m8PortableFileName('主线', 0, 1)).toBe('主线-m0-r1.shinobi.gz');
    expect(m8PortableFileName('a/b\\c:d*e?f"g<h>i|j', 12, 3)).toBe('a-b-c-d-e-f-g-h-i-j-m12-r3.shinobi.gz');
    expect(m8PortableFileName('line\nfeed\u0000tab', 0, 0)).toBe('line-feed-tab-m0-r0.shinobi.gz');
    expect(m8PortableFileName('   ', 5, 2)).toBe('branch-m5-r2.shinobi.gz');
    const long = m8PortableFileName('x'.repeat(200), 868, 99);
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('-m868-r99.shinobi.gz')).toBe(true);
    expect(() => m8PortableFileName('label', -1, 0)).toThrow(RangeError);
    expect(() => m8PortableFileName('label', 0, -1)).toThrow(RangeError);
  });
});

describe('M8 size caps and streaming guards (design §8.2, I-26)', () => {
  it('enforces the file cap and document cap exactly with the byte guard (no large allocation)', () => {
    const fileGuard: M8ByteGuard = createM8ByteGuard(M8_MAX_PORTABLE_FILE_BYTES, 'IMPORT_TOO_LARGE', 'file');
    expect(fileGuard.maxBytes).toBe(16_777_216);
    fileGuard.add(M8_MAX_PORTABLE_FILE_BYTES);
    expect(fileGuard.totalBytes).toBe(16_777_216);
    expect(syncError(() => fileGuard.add(1)).code).toBe('IMPORT_TOO_LARGE');
    expect(fileGuard.totalBytes).toBe(16_777_216);
    expect(syncError(() => createM8ByteGuard(M8_MAX_PORTABLE_FILE_BYTES, 'IMPORT_TOO_LARGE', 'file')
      .add(M8_MAX_PORTABLE_FILE_BYTES + 1)).code).toBe('IMPORT_TOO_LARGE');

    const docGuard = createM8ByteGuard(M8_MAX_PORTABLE_DOCUMENT_BYTES, 'IMPORT_TOO_LARGE', 'document');
    for (let index = 0; index < 67; index += 1) docGuard.add(1_000_000);
    docGuard.add(108_864);
    expect(docGuard.totalBytes).toBe(67_108_864);
    expect(syncError(() => docGuard.add(1)).code).toBe('IMPORT_TOO_LARGE');
    expect(docGuard.totalBytes).toBe(67_108_864);
    expect(syncError(() => createM8ByteGuard(M8_MAX_PORTABLE_DOCUMENT_BYTES, 'IMPORT_TOO_LARGE', 'document')
      .add(M8_MAX_PORTABLE_DOCUMENT_BYTES + 1)).code).toBe('IMPORT_TOO_LARGE');
    expect(createM8ByteGuard(M8_MAX_PORTABLE_DOCUMENT_BYTES, 'IMPORT_TOO_LARGE', 'document').add(67_108_864))
      .toBeUndefined();
    expect(() => createM8ByteGuard(-1, 'IMPORT_TOO_LARGE', 'document')).toThrow(RangeError);
    expect(syncError(() => createM8ByteGuard(10, 'EXPORT_TOO_LARGE', 'export').add(11)).code)
      .toBe('EXPORT_TOO_LARGE');
  });

  it('accepts a 16,777,216 byte file and rejects 16,777,217 bytes at decode', async () => {
    const accepted = await decodeM8PortableArchive(new Uint8Array(M8_MAX_PORTABLE_FILE_BYTES));
    expect(accepted.compression).toBe('none');
    expect(accepted.text.length).toBe(M8_MAX_PORTABLE_FILE_BYTES);
    await expectAsyncCode(
      decodeM8PortableArchive(new Uint8Array(M8_MAX_PORTABLE_FILE_BYTES + 1)),
      'IMPORT_TOO_LARGE',
    );
  });

  it('enforces export file and document caps without partial output', async () => {
    const compressed = await encodeM8PortableArchive(ARCHIVE);
    const atFileCap: M8ArchiveCodecOptions = { maxFileBytes: compressed.byteLength };
    const encodedAtCap = await encodeM8PortableArchive(ARCHIVE, atFileCap);
    expect(encodedAtCap.byteLength).toBeLessThanOrEqual(M8_MAX_PORTABLE_FILE_BYTES);
    await expectAsyncCode(
      encodeM8PortableArchive(ARCHIVE, { maxFileBytes: compressed.byteLength - 1 }),
      'EXPORT_TOO_LARGE',
    );
    const documentLength = new TextEncoder().encode(JSON.stringify({ ...ARCHIVE, compression: 'gzip' })).byteLength;
    await expectAsyncCode(
      encodeM8PortableArchive(ARCHIVE, { maxDocumentBytes: documentLength - 1 }),
      'EXPORT_TOO_LARGE',
    );
    await expectAsyncCode(
      encodeM8PortableArchive(ARCHIVE, { maxDocumentBytes: 0 }),
      'EXPORT_TOO_LARGE',
    );
    expect(documentLength).toBeGreaterThan(1_000);
  });

  it('enforces decode file and decompressed document caps through injected limits', async () => {
    const compressed = await encodeM8PortableArchive(ARCHIVE);
    const decoded = await decodeM8PortableArchive(compressed);
    const documentLength = new TextEncoder().encode(decoded.text).byteLength;
    const atLimit = await decodeM8PortableArchive(compressed, { maxDocumentBytes: documentLength });
    expect(atLimit.text).toBe(decoded.text);
    await expectAsyncCode(
      decodeM8PortableArchive(compressed, { maxDocumentBytes: documentLength - 1 }),
      'IMPORT_TOO_LARGE',
    );
    await expectAsyncCode(
      decodeM8PortableArchive(compressed, { maxFileBytes: compressed.byteLength - 1 }),
      'IMPORT_TOO_LARGE',
    );
    const plainBytes = new TextEncoder().encode(JSON.stringify(plainDocument(ARCHIVE)));
    const plainAtLimit = await decodeM8PortableArchive(plainBytes, { maxDocumentBytes: plainBytes.byteLength });
    expect(plainAtLimit.compression).toBe('none');
    await expectAsyncCode(
      decodeM8PortableArchive(plainBytes, { maxDocumentBytes: plainBytes.byteLength - 1 }),
      'IMPORT_TOO_LARGE',
    );
    // A tiny document cap aborts the gzip stream early without buffering the whole document.
    await expectAsyncCode(
      decodeM8PortableArchive(compressed, { maxDocumentBytes: 64 }),
      'IMPORT_TOO_LARGE',
    );
  });

  it('rejects gzip truncation, corruption, bad gzip payloads and non-JSON text', async () => {
    const compressed = await encodeM8PortableArchive(ARCHIVE);
    await expectAsyncCode(
      decodeM8PortableArchive(compressed.slice(0, compressed.byteLength - 8)),
      'IMPORT_INVALID_ARCHIVE',
    );
    await expectAsyncCode(
      decodeM8PortableArchive(compressed.slice(0, 20)),
      'IMPORT_INVALID_ARCHIVE',
    );
    const corrupted = Uint8Array.from(compressed);
    corrupted[corrupted.byteLength - 5] = (corrupted[corrupted.byteLength - 5]! + 1) & 0xff;
    await expectAsyncCode(decodeM8PortableArchive(corrupted), 'IMPORT_INVALID_ARCHIVE');
    await expectAsyncCode(
      decodeM8PortableArchive(Uint8Array.from([0x1f, 0x8b, 0x00, 0x01, 0x02, 0x03])),
      'IMPORT_INVALID_ARCHIVE',
    );
    const nonJson = new TextEncoder().encode('this is not json');
    const decoded = await decodeM8PortableArchive(nonJson);
    expect(decoded.compression).toBe('none');
    expect(syncError(() => parseM8PortableArchive(decoded.text, { compression: decoded.compression })).code)
      .toBe('IMPORT_INVALID_JSON');
    const gzipNonJson = await gzipRaw(nonJson);
    const decodedGzip = await decodeM8PortableArchive(gzipNonJson);
    expect(decodedGzip.compression).toBe('gzip');
    expect(syncError(() => parseM8PortableArchive(decodedGzip.text, { compression: 'gzip' })).code)
      .toBe('IMPORT_INVALID_JSON');
    const empty = await decodeM8PortableArchive(new Uint8Array());
    expect(syncError(() => parseM8PortableArchive(empty.text, { compression: empty.compression })).code)
      .toBe('IMPORT_INVALID_JSON');
    expect(syncError(() => parseM8PortableArchive('[]')).code).toBe('IMPORT_INVALID_FORMAT');
    expect(syncError(() => parseM8PortableArchive('null')).code).toBe('IMPORT_INVALID_FORMAT');
  });
});

describe('M8 tamper rejection matrix (design §8.2, M8-P-03)', () => {
  it('rejects a tampered envelope checksum and tampered state', async () => {
    const doc = plainDocument(ARCHIVE);
    doc.checksum = `sha256:${'0'.repeat(64)}`;
    await expectDocumentCode(doc, 'IMPORT_CHECKSUM_MISMATCH');

    const stateDoc = plainDocument(ARCHIVE);
    (stateDoc.state as Record<string, unknown>).revision = 99;
    await expectDocumentCode(stateDoc, 'IMPORT_CHECKSUM_MISMATCH');
  });

  it('rejects tampered event payloads, deleted events and history checksum edits', async () => {
    const payloadDoc = plainDocument(ARCHIVE);
    const payloadEvents = documentHistory(payloadDoc).events as Array<Record<string, unknown>>;
    const firstPayload = payloadEvents.find((event) =>
      typeof event.payload === 'object' && event.payload !== null && !Array.isArray(event.payload));
    expect(firstPayload).toBeDefined();
    (firstPayload!.payload as Record<string, unknown>).tamperProbe = true;
    await expectDocumentCode(payloadDoc, 'IMPORT_INVALID_ARCHIVE');

    const schemaDoc = plainDocument(ARCHIVE);
    const schemaHistory = documentHistory(schemaDoc);
    const schemaEvents = schemaHistory.events as Array<Record<string, unknown>>;
    const victim = schemaEvents.find((event) =>
      typeof event.payload === 'object' && event.payload !== null && !Array.isArray(event.payload))!;
    (victim.payload as Record<string, unknown>).unexpected = true;
    recomputeHistoryChecksum(schemaHistory);
    await expectDocumentCode(schemaDoc, 'IMPORT_INVALID_ARCHIVE');

    const dropDoc = plainDocument(ARCHIVE);
    const dropHistory = documentHistory(dropDoc);
    (dropHistory.events as unknown[]).pop();
    await expectDocumentCode(dropDoc, 'IMPORT_INVALID_ARCHIVE');

    const checksumDoc = plainDocument(ARCHIVE);
    const checksumHistory = documentHistory(checksumDoc);
    checksumHistory.checksum = `sha256:${'a'.repeat(64)}`;
    await expectDocumentCode(checksumDoc, 'IMPORT_INVALID_ARCHIVE');

    const formatDoc = plainDocument(ARCHIVE);
    documentHistory(formatDoc).formatVersion = 6;
    await expectDocumentCode(formatDoc, 'IMPORT_INVALID_ARCHIVE');

    const sequenceDoc = plainDocument(ARCHIVE);
    const sequenceHistory = documentHistory(sequenceDoc);
    const sequenceEvents = sequenceHistory.events as Array<Record<string, unknown>>;
    sequenceEvents[0]!.sequence = 2;
    recomputeHistoryChecksum(sequenceHistory);
    await expectDocumentCode(sequenceDoc, 'IMPORT_INVALID_ARCHIVE');

    const markerDoc = plainDocument(ARCHIVE);
    const markerHistory = documentHistory(markerDoc);
    const markerEvents = markerHistory.events as Array<Record<string, unknown>>;
    const marker = markerEvents[markerEvents.length - 1]!;
    (marker.payload as Record<string, unknown>).sourceWorldId = 'world_000000000000';
    recomputeHistoryChecksum(markerHistory);
    await expectDocumentCode(markerDoc, 'IMPORT_INVALID_ARCHIVE');
  });

  it('rejects compression lies in both directions', async () => {
    const liePlain = plainDocument(ARCHIVE);
    liePlain.compression = 'gzip';
    await expectDocumentCode(liePlain, 'IMPORT_INVALID_FORMAT');

    const lieGzip = plainDocument(ARCHIVE);
    lieGzip.compression = 'none';
    const gzipBytes = await gzipRaw(new TextEncoder().encode(JSON.stringify(lieGzip)));
    await expectAsyncCode(decodeM8PortableArchive(gzipBytes), 'IMPORT_INVALID_FORMAT');
  });

  it('rejects a gzip-wrapped legacy v1 document at decode (design §8.3)', async () => {
    const legacy = JSON.stringify({ format: SAVE_FORMAT, formatVersion: 1, engineVersion: '0.9.0' });
    const gzipLegacy = await gzipRaw(new TextEncoder().encode(legacy));
    await expectAsyncCode(decodeM8PortableArchive(gzipLegacy), 'IMPORT_INVALID_FORMAT');
  });

  it('rejects incompatible engines and unsupported state schema versions', async () => {
    const engineDoc = plainDocument(ARCHIVE);
    engineDoc.engineVersion = '0.11.0';
    await expectDocumentCode(engineDoc, 'IMPORT_INCOMPATIBLE');

    const olderSchema = plainDocument(ARCHIVE);
    (olderSchema.state as Record<string, unknown>).schemaVersion = 9;
    await expectDocumentCode(olderSchema, 'IMPORT_UNSUPPORTED_VERSION');

    const newerSchema = plainDocument(ARCHIVE);
    (newerSchema.state as Record<string, unknown>).schemaVersion = 11;
    await expectDocumentCode(newerSchema, 'IMPORT_UNSUPPORTED_VERSION');

    const contentDoc = plainDocument(ARCHIVE);
    contentDoc.contentManifestHash = `sha256:${'b'.repeat(64)}`;
    await expectDocumentCode(contentDoc, 'IMPORT_INCOMPATIBLE');

    const newerFormat = plainDocument(ARCHIVE);
    newerFormat.formatVersion = 3;
    await expectDocumentCode(newerFormat, 'IMPORT_UNSUPPORTED_VERSION');

    const wrongFormat = plainDocument(ARCHIVE);
    wrongFormat.format = 'other-format';
    await expectDocumentCode(wrongFormat, 'IMPORT_INVALID_FORMAT');
  });

  it('rejects state schema violations and history cross-check mismatches as invalid archives', async () => {
    const countDoc = plainDocument(ARCHIVE);
    const countState = countDoc.state as Record<string, unknown>;
    countState.currentMonthEventCount = (countState.currentMonthEventCount as number) + 1;
    recomputeStateChecksum(countDoc);
    await expectDocumentCode(countDoc, 'IMPORT_INVALID_ARCHIVE');

    const extraKeyDoc = plainDocument(ARCHIVE);
    (extraKeyDoc.state as Record<string, unknown>).branchId = 'main';
    recomputeStateChecksum(extraKeyDoc);
    await expectDocumentCode(extraKeyDoc, 'IMPORT_INVALID_ARCHIVE');

    const other = buildFixture('m8-archive-other-seed');
    expect(syncError(() => validateM8ArchiveState(other.state, FIXTURE.history)).code)
      .toBe('IMPORT_INVALID_ARCHIVE');
    expect(validateM8ArchiveState(FIXTURE.state, FIXTURE.history)).toEqual(FIXTURE.state);
    expect(syncError(() => validateM8ArchiveState({ ...FIXTURE.state, branchId: 'x' }, FIXTURE.history)).code)
      .toBe('IMPORT_INVALID_ARCHIVE');
  });
});

describe('M8 legacy v1 route and frozen M7 reader rejection (design §8.3, M8-P-08)', () => {
  const TINY_LEGACY = JSON.stringify({
    format: SAVE_FORMAT,
    formatVersion: 1,
    engineVersion: '0.9.0',
  });

  it('routes plain legacy v1/0.9.0 documents to legacy-m7 without migrating', () => {
    const byVersion = parseM8PortableArchive(TINY_LEGACY);
    expect(byVersion).toEqual({ kind: 'legacy-m7', text: TINY_LEGACY });
    const legacy: M8ParseLegacyResult = byVersion as M8ParseLegacyResult;
    expect(legacy.kind).toBe('legacy-m7');

    const byEngine = JSON.stringify({ format: SAVE_FORMAT, formatVersion: 2, engineVersion: '0.9.0' });
    expect(parseM8PortableArchive(byEngine)).toEqual({ kind: 'legacy-m7', text: byEngine });
    const options: M8ArchiveValidationOptions = { compression: 'none' };
    expect(parseM8PortableArchive(TINY_LEGACY, options)).toEqual({ kind: 'legacy-m7', text: TINY_LEGACY });
  });

  it('does not take the legacy route for a gzip-wrapped v1 document', () => {
    const error = syncError(() => parseM8PortableArchive(TINY_LEGACY, { compression: 'gzip' }));
    expect(error.code).toBe('IMPORT_INVALID_FORMAT');
  });

  it('returns the untouched legacy text for the frozen M7 portable fixture', () => {
    const fixturePath = path.join(ROOT, 'tests/fixtures/m7-portable-archive.json');
    const text = readFileSync(fixturePath, 'utf8');
    const result = parseM8PortableArchive(text);
    expect(result.kind).toBe('legacy-m7');
    expect((result as M8ParseLegacyResult).text).toBe(text);
  });

  it('is rejected by the frozen M7 reader in both plain and gzip form', async () => {
    const plainText = JSON.stringify({ ...ARCHIVE, compression: 'none' });
    let plainError: unknown;
    try {
      parseM7PortableArchive(plainText);
    } catch (error) {
      plainError = error;
    }
    expect(plainError).toBeInstanceOf(ArchiveError);
    expect((plainError as ArchiveError).code).toBe('IMPORT_INVALID_FORMAT');

    const compressed = await encodeM8PortableArchive(ARCHIVE);
    const gzipText = new TextDecoder().decode(compressed);
    let gzipError: unknown;
    try {
      parseM7PortableArchive(gzipText);
    } catch (error) {
      gzipError = error;
    }
    expect(gzipError).toBeInstanceOf(ArchiveError);
    expect((gzipError as ArchiveError).code).toBe('IMPORT_INVALID_JSON');
  });
});

describe('M8 durable header v7 and history v7 validation (design §4.1, §8.1)', () => {
  it('creates and validates the header with branch metadata and checksum', () => {
    const header = buildHeader(FIXTURE);
    expect(header.formatVersion).toBe(7);
    expect(header.engineVersion).toBe('0.10.0');
    expect(header.schemaVersion).toBe(10);
    expect(header.contentVersion).toBe('shinobi-m8@1.0.0');
    expect(header.branchId).toBe('main');
    expect(header.parentBranchId).toBeNull();
    expect(header.forkRevision).toBeNull();
    expect(m8DurableHeaderChecksum(header)).toBe(header.checksum);
    expect(validateM8DurableHeaderV7(header)).toEqual(header);
    const derived = buildHeader(FIXTURE, {}, {
      branchId: 'branch_0001', label: '支线', parentBranchId: 'main', forkRevision: 3,
    });
    expect(derived.parentBranchId).toBe('main');
    expect(derived.forkRevision).toBe(3);
    expect(validateM8DurableHeaderV7(derived).branchId).toBe('branch_0001');
  });

  it('rejects header checksum, relation and branch-pair tampering', () => {
    const header = buildHeader(FIXTURE);
    const body: Omit<M8DurableHeaderV7, 'checksum'> = { ...header };
    expect(syncError(() => validateM8DurableHeaderV7({ ...header, revision: header.revision + 1 })).code)
      .toBe('IMPORT_CHECKSUM_MISMATCH');
    expect(syncError(() => createM8DurableHeaderV7({
      ...body,
      worldUpgradedSequence: header.headSequence + 1,
    })).code).toBe('IMPORT_INVALID_FORMAT');
    expect(syncError(() => createM8DurableHeaderV7({
      ...body,
      parentBranchId: 'main',
      forkRevision: null,
    })).code).toBe('IMPORT_INVALID_FORMAT');
    expect(syncError(() => createM8DurableHeaderV7({
      ...body,
      branchId: 'main',
      parentBranchId: 'other',
      forkRevision: 1,
    })).code).toBe('IMPORT_INVALID_FORMAT');
    expect(syncError(() => createM8DurableHeaderV7({
      ...body,
      migrationId: 'a'.repeat(64),
    })).code).toBe('IMPORT_INVALID_FORMAT');
    expect(syncError(() => createM8DurableHeaderV7({
      ...body,
      origin: `migrated:${'b'.repeat(64)}`,
    })).code).toBe('IMPORT_INVALID_FORMAT');
  });

  it('validates history against the header and rejects mismatched headers', () => {
    const header = buildHeader(FIXTURE);
    const validated = validateM8PortableHistoryV7(FIXTURE.history, { header });
    expect(validated.checksum).toBe(FIXTURE.history.checksum);
    const other = buildFixture('m8-archive-other-seed');
    const otherHeader = buildHeader(other);
    expect(syncError(() => validateM8PortableHistoryV7(FIXTURE.history, { header: otherHeader })).code)
      .toBe('IMPORT_INVALID_ARCHIVE');
    const body: Omit<M8PortableHistoryV7, 'checksum'> = JSON.parse(
      JSON.stringify(FIXTURE.history),
    ) as Omit<M8PortableHistoryV7, 'checksum'>;
    delete (body as { checksum?: string }).checksum;
    const checksumBody: M8PortableHistoryChecksumBody = body;
    expect(m8PortableHistoryChecksum(checksumBody)).toBe(FIXTURE.history.checksum);
    expect(createM8PortableHistoryV7(body).checksum).toBe(FIXTURE.history.checksum);
  });

  it('rejects history checksum, version and range tampering directly', () => {
    const tamperedChecksum = { ...FIXTURE.history, checksum: `sha256:${'c'.repeat(64)}` };
    expect(syncError(() => validateM8PortableHistoryV7(tamperedChecksum)).code).toBe('IMPORT_INVALID_ARCHIVE');
    const tamperedVersion = { ...FIXTURE.history, formatVersion: 6 };
    expect(syncError(() => validateM8PortableHistoryV7(tamperedVersion)).code).toBe('IMPORT_INVALID_ARCHIVE');
    const rangeTampered = { ...FIXTURE.history, headSequence: FIXTURE.history.headSequence + 1 };
    expect(syncError(() => validateM8PortableHistoryV7(rangeTampered)).code).toBe('IMPORT_INVALID_ARCHIVE');
  });
});

describe('M8 module layer boundary (design §8.1 no network)', () => {
  it('contains no network primitives and no worker/app imports', () => {
    const source = readFileSync(path.join(ROOT, 'src/persistence/m8Archive.ts'), 'utf8');
    expect(/\bfetch\b|\bXMLHttpRequest\b|\bWebSocket\b/u.test(source)).toBe(false);
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/gu)].map((match) => match[1]!);
    for (const specifier of specifiers) {
      expect(specifier).not.toMatch(/(\/workers\/|\/app\/|workers\/|app\/)/u);
    }
  });
});
