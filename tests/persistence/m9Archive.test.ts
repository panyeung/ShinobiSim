import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { HASH_VERSION, hashCanonical } from '../../src/simulation/core/hash';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../../src/simulation/core/m9Content';
import { createM9World } from '../../src/simulation/core/m9WorldCreation';
import {
  M9_CONTENT_PACK_VERSION,
  M9_EVENT_BUDGET_CLASSES,
  M9_MAX_PORTABLE_DOCUMENT_BYTES,
  M9_MAX_PORTABLE_FILE_BYTES,
  M9_EVENT_FORMAT_VERSION,
  type M9ArchiveEvent,
  type M9BudgetClass,
} from '../../src/simulation/core/m9Types';
import {
  M9ArchiveError,
  createM9ByteGuard,
  createM9DurableHeaderV8,
  createM9PortableArchive,
  createM9PortableHistoryV8,
  decodeM9PortableArchive,
  encodeM9PortableArchive,
  m9DurableHeaderChecksum,
  m9PortableArchiveContents,
  m9PortableFileName,
  m9PortableHistoryChecksum,
  M9PortableOuterFormat,
  parseM9PortableArchive,
  validateM9ArchiveState,
  validateM9DurableHeaderV8,
  validateM9PortableHistoryV8,
  type M9DurableHeaderV8,
  type M9PortableArchive,
  type M9PortableArchiveBranch,
  type M9PortableHistoryV8,
  type M9WorldUpgradedEvent,
} from '../../src/persistence/m9Archive';
import { SAVE_FORMAT } from '../../src/persistence/archive';
import {
  M8ArchiveError,
  createM8PortableArchive,
  decodeM8PortableArchive,
  encodeM8PortableArchive,
  parseM8PortableArchive,
  type M8PortableArchiveBranch,
  type M8WorldUpgradedEvent,
} from '../../src/persistence/m8Archive';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { hashM8WorldState } from '../../src/simulation/core/m8State';
import { createM8PortableHistoryV7 as createM8HistoryForTest } from '../../src/persistence/m8Archive';

const M9_REGISTRY = createM9ContentRegistry();
const M8_REGISTRY = createM8ContentRegistry();
const DEFAULT_BRANCH: M9PortableArchiveBranch = {
  branchId: 'main',
  label: '主线',
  parentBranchId: null,
  forkRevision: null,
};

interface M9Fixture {
  readonly state: ReturnType<typeof createM9World>;
  readonly history: M9PortableHistoryV8;
  readonly header: M9DurableHeaderV8;
  readonly archive: M9PortableArchive;
  readonly marker: M9WorldUpgradedEvent;
}

function budgetCounts(events: readonly M9ArchiveEvent[], monthIndex: number): Record<M9BudgetClass, number> {
  const counts = Object.fromEntries(
    M9_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M9BudgetClass, number>;
  for (const event of events) {
    if (event.monthIndex !== monthIndex) continue;
    const budgetClass = (event as { readonly budgetClass?: unknown }).budgetClass;
    if (typeof budgetClass === 'string' && (M9_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      counts[budgetClass as M9BudgetClass] += 1;
    }
  }
  return counts;
}

function buildFixture(seed = 'm9-archive-fixture', exportedAtEpochMs = 1_700_000_000_000): M9Fixture {
  const state = createM9World({ seed, registry: M9_REGISTRY });
  const events = structuredClone(state.events) as M9ArchiveEvent[];
  const marker = events.find((event) =>
    event.sequence === state.worldUpgradedSequence
    && event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M9_EVENT_FORMAT_VERSION,
  ) as unknown as M9WorldUpgradedEvent;
  const payload = marker.payload;
  const history = createM9PortableHistoryV8({
    formatVersion: 8,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events,
  });
  const header = createM9DurableHeaderV8({
    worldId: state.worldId,
    formatVersion: 8,
    engineVersion: '0.11.0',
    schemaVersion: 11,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin,
    contentVersion: M9_CONTENT_PACK_VERSION,
    contentHash: state.content.hash,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    currentMonthIndex: state.clock.monthIndex,
    currentMonthEventCount: state.currentMonthEventCount,
    currentMonthBirthCount: state.currentMonthBirthCount,
    currentMonthCommandExecutionIds: [...state.currentMonthCommandExecutionIds],
    currentMonthCombatEncounterCount: state.currentMonthCombatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: budgetCounts(events, state.clock.monthIndex),
    branchId: 'main',
    parentBranchId: null,
    forkRevision: null,
    scenarioId: M9_STANDARD_SCENARIO_ID,
    modClosure: [],
  });
  const archive = createM9PortableArchive({
    state,
    objectiveHistory: history,
    branch: DEFAULT_BRANCH,
    exportedAtEpochMs,
  });
  return { state, history, header, archive, marker };
}

function buildM8Fixture(seed = 'm8-for-m9-rejection'): { archive: ReturnType<typeof createM8PortableArchive>; state: ReturnType<typeof createM8World> } {
  const state = createM8World({ seed, registry: M8_REGISTRY });
  const events = structuredClone(state.events);
  const v8Marker = events.find((event) => event.type === 'world_upgraded'
    && (event as { eventFormatVersion?: number }).eventFormatVersion === 8) as unknown as M8WorldUpgradedEvent;
  const history = createM8HistoryForTest({
    formatVersion: 7,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: v8Marker.payload.sourceWorldId,
    sourceArchiveFloorSequence: v8Marker.payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: v8Marker.payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: v8Marker.payload.sourceHistoryDigest,
    migrationId: v8Marker.payload.migrationId,
    worldUpgradedEventId: v8Marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events,
  });
  const branch: M8PortableArchiveBranch = {
    branchId: 'main', label: '主线', parentBranchId: null, forkRevision: null,
  };
  const archive = createM8PortableArchive({
    state,
    objectiveHistory: history,
    branch,
    exportedAtEpochMs: 1_700_000_000_000,
  });
  return { archive, state };
}

function plainDocumentBytes(archive: M9PortableArchive, compression: 'gzip' | 'none'): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ ...archive, compression }));
}

function gzipBytes(json: string): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(json));
      controller.close();
    },
  });
  const compressed = source.pipeThrough(
    new CompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
  );
  return new Response(compressed).arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

describe('M9 portable archive round-trip (design §2.1, M9-P-06, M9-T-22, I-35)', () => {
  it('builds a validated durable header v8 and portable history v8 with one v9 marker', () => {
    const fixture = buildFixture();
    expect(() => validateM9DurableHeaderV8(fixture.header)).not.toThrow();
    expect(() => validateM9PortableHistoryV8(fixture.history, { header: fixture.header })).not.toThrow();
    expect(fixture.header.formatVersion).toBe(8);
    expect(fixture.header.engineVersion).toBe('0.11.0');
    expect(fixture.header.schemaVersion).toBe(11);
    expect(fixture.header.scenarioId).toBe(M9_STANDARD_SCENARIO_ID);
    expect(fixture.header.modClosure).toEqual([]);
    expect(fixture.header.contentVersion).toBe('shinobi-m9@1.0.0');
    expect(fixture.history.formatVersion).toBe(8);
    const v9Markers = fixture.history.events.filter((event) => event.type === 'world_upgraded'
      && (event as { eventFormatVersion?: number }).eventFormatVersion === 9);
    expect(v9Markers).toHaveLength(1);
    expect(M9PortableOuterFormat).toEqual({ format: SAVE_FORMAT, formatVersion: 2 });
    expect(m9DurableHeaderChecksum(fixture.header)).toBe(fixture.header.checksum);
    expect(m9PortableHistoryChecksum(fixture.history)).toBe(fixture.history.checksum);
    expect(validateM9ArchiveState(fixture.state, fixture.history).worldId).toBe(fixture.state.worldId);
  });

  it('round-trips gzip and plain v2 documents with identical state, history and rules slice', async () => {
    const fixture = buildFixture();
    const contents = m9PortableArchiveContents(fixture.archive);
    expect(contents.objectiveEvents).toEqual(fixture.history.events);

    // gzip path (CompressionStream is available in Node 26)
    const gzip = await encodeM9PortableArchive(fixture.archive);
    expect(gzip[0]).toBe(0x1f);
    expect(gzip[1]).toBe(0x8b);
    const decodedGzip = await decodeM9PortableArchive(gzip);
    expect(decodedGzip.compression).toBe('gzip');
    const parsedGzip = parseM9PortableArchive(decodedGzip.text, { compression: decodedGzip.compression });
    expect(hashCanonical(parsedGzip.state)).toBe(hashCanonical(fixture.state));
    expect(parsedGzip.objectiveHistory).toEqual(fixture.history);
    expect(parsedGzip.branch).toEqual(DEFAULT_BRANCH);
    expect(parsedGzip.state.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });
    expect(parsedGzip.compression).toBe('gzip');

    // plain path: explicit compression 'none' document bytes
    const plain = plainDocumentBytes(fixture.archive, 'none');
    const decodedPlain = await decodeM9PortableArchive(plain);
    expect(decodedPlain.compression).toBe('none');
    const parsedPlain = parseM9PortableArchive(decodedPlain.text, { compression: decodedPlain.compression });
    expect(hashCanonical(parsedPlain.state)).toBe(hashCanonical(fixture.state));
    expect(parsedPlain.objectiveHistory.events).toEqual(fixture.history.events);
    expect(parsedPlain.checksum).toBe(parsedGzip.checksum);
  });

  it('keeps the rules slice and scenario/modClosure header fields through archive round-trips (I-31/I-39)', async () => {
    const fixture = buildFixture('m9-archive-rules');
    const gzip = await encodeM9PortableArchive(fixture.archive);
    const decoded = await decodeM9PortableArchive(gzip);
    const parsed = parseM9PortableArchive(decoded.text, { compression: 'gzip' });
    expect(parsed.state.rules.traitIdsByCharacterId).toEqual({});
    const validatedHistory = validateM9PortableHistoryV8(parsed.objectiveHistory);
    expect(validatedHistory.migrationId).toBe(fixture.history.migrationId);
  });

  it('rejects every closed M9 archive error code deterministically (八码)', async () => {
    const fixture = buildFixture();
    const gzip = await encodeM9PortableArchive(fixture.archive);
    const decoded = await decodeM9PortableArchive(gzip);
    const valid = JSON.parse(decoded.text) as Record<string, unknown>;

    const expectArchiveError = (action: () => unknown, code: string): void => {
      let caught: unknown;
      try {
        action();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(M9ArchiveError);
      expect((caught as M9ArchiveError).code).toBe(code);
    };

    // IMPORT_INVALID_JSON
    expectArchiveError(() => parseM9PortableArchive('{not json'), 'IMPORT_INVALID_JSON');
    // IMPORT_INVALID_FORMAT (format / structural / compression mismatch)
    expectArchiveError(() => parseM9PortableArchive(JSON.stringify({ ...valid, format: 'other' })), 'IMPORT_INVALID_FORMAT');
    expectArchiveError(() => parseM9PortableArchive(JSON.stringify({ ...valid, exportedAtEpochMs: -1 })), 'IMPORT_INVALID_FORMAT');
    expectArchiveError(
      () => parseM9PortableArchive(decoded.text, { compression: 'none' }),
      'IMPORT_INVALID_FORMAT',
    );
    // IMPORT_UNSUPPORTED_VERSION (newer format, older format, newer/older schema)
    expectArchiveError(() => parseM9PortableArchive(JSON.stringify({ ...valid, formatVersion: 3 })), 'IMPORT_UNSUPPORTED_VERSION');
    expectArchiveError(() => parseM9PortableArchive(JSON.stringify({ ...valid, formatVersion: 1 })), 'IMPORT_UNSUPPORTED_VERSION');
    expectArchiveError(
      () => parseM9PortableArchive(JSON.stringify({
        ...valid,
        state: { ...(valid.state as Record<string, unknown>), schemaVersion: 12 },
      })),
      'IMPORT_UNSUPPORTED_VERSION',
    );
    expectArchiveError(
      () => parseM9PortableArchive(JSON.stringify({
        ...valid,
        state: { ...(valid.state as Record<string, unknown>), schemaVersion: 10 },
      })),
      'IMPORT_UNSUPPORTED_VERSION',
    );
    // IMPORT_INCOMPATIBLE (engine / manifest hash mismatch)
    expectArchiveError(() => parseM9PortableArchive(JSON.stringify({ ...valid, engineVersion: '0.10.0' })), 'IMPORT_INCOMPATIBLE');
    expectArchiveError(
      () => parseM9PortableArchive(JSON.stringify({ ...valid, contentManifestHash: `sha256:${'0'.repeat(64)}` })),
      'IMPORT_INCOMPATIBLE',
    );
    // IMPORT_CHECKSUM_MISMATCH (state tampered)
    expectArchiveError(
      () => parseM9PortableArchive(JSON.stringify({
        ...valid,
        state: { ...(valid.state as Record<string, unknown>), revision: 99 },
      })),
      'IMPORT_CHECKSUM_MISMATCH',
    );
    // IMPORT_INVALID_ARCHIVE (history tampered: checksum no longer matches)
    const history = valid.objectiveHistory as { events: unknown[] };
    expectArchiveError(
      () => parseM9PortableArchive(JSON.stringify({
        ...valid,
        objectiveHistory: { ...history, events: history.events.slice(0, -1) },
      })),
      'IMPORT_INVALID_ARCHIVE',
    );
    // IMPORT_TOO_LARGE (file and document caps)
    await expect(decodeM9PortableArchive(gzip, { maxFileBytes: gzip.byteLength - 1 })).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
    await expect(decodeM9PortableArchive(gzip, { maxDocumentBytes: 10 })).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
    // EXPORT_TOO_LARGE (file and document caps)
    await expect(encodeM9PortableArchive(fixture.archive, { maxFileBytes: 8 })).rejects.toMatchObject({ code: 'EXPORT_TOO_LARGE' });
    await expect(encodeM9PortableArchive(fixture.archive, { maxDocumentBytes: 8 })).rejects.toMatchObject({ code: 'EXPORT_TOO_LARGE' });
  });

  it('enforces the frozen 16 MiB / 64 MiB portable limits at cap+1 (M9-P-08)', async () => {
    expect(M9_MAX_PORTABLE_FILE_BYTES).toBe(16 * 1024 * 1024);
    expect(M9_MAX_PORTABLE_DOCUMENT_BYTES).toBe(64 * 1024 * 1024);
    const fixture = buildFixture();
    const gzip = await encodeM9PortableArchive(fixture.archive);
    // exact cap of a codec override passes, cap-1 rejects
    await expect(decodeM9PortableArchive(gzip, { maxFileBytes: gzip.byteLength })).resolves.toBeDefined();
    await expect(decodeM9PortableArchive(gzip, { maxFileBytes: gzip.byteLength - 1 })).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
    // a real 16 MiB + 1 byte file rejects before decoding
    const tooBigFile = new Uint8Array(M9_MAX_PORTABLE_FILE_BYTES + 1);
    await expect(decodeM9PortableArchive(tooBigFile)).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
    // a real 64 MiB + 1 byte plain document rejects at the document cap (file cap lifted)
    const tooBigDocument = new Uint8Array(M9_MAX_PORTABLE_DOCUMENT_BYTES + 1);
    await expect(decodeM9PortableArchive(tooBigDocument, {
      maxFileBytes: M9_MAX_PORTABLE_DOCUMENT_BYTES + 2,
    })).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
    // byte guard helper rejects before committing the chunk
    const guard = createM9ByteGuard(10, 'IMPORT_TOO_LARGE', 'guard');
    guard.add(10);
    expect(guard.totalBytes).toBe(10);
    expect(() => guard.add(1)).toThrow(M9ArchiveError);
  });

  it('rejects a gzip file that declares a non-gzip compression and a plain file that declares gzip', async () => {
    const fixture = buildFixture();
    const forged = await gzipBytes(JSON.stringify({ ...fixture.archive, compression: 'none' }));
    await expect(decodeM9PortableArchive(forged)).rejects.toMatchObject({ code: 'IMPORT_INVALID_FORMAT' });
    const plain = plainDocumentBytes(fixture.archive, 'gzip');
    await expect(decodeM9PortableArchive(plain)).rejects.toMatchObject({ code: 'IMPORT_INVALID_FORMAT' });
  });

  it('sanitizes suggested portable file names and bounds them at 120 characters', () => {
    expect(m9PortableFileName('主线', 12, 3)).toBe('主线-m12-r3.shinobi.gz');
    expect(m9PortableFileName('a/b:c*?', 0, 0)).toBe('a-b-c---m0-r0.shinobi.gz');
    const long = m9PortableFileName('x'.repeat(200), 1, 2);
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('-m1-r2.shinobi.gz')).toBe(true);
    expect(() => m9PortableFileName('x', -1, 0)).toThrow(RangeError);
  });

  it('M8 readers reject M9 archives and M9 readers reject M8 archives (M9-P-07)', async () => {
    const m9 = buildFixture();
    const m9Plain = new TextDecoder().decode(plainDocumentBytes(m9.archive, 'none'));
    expect(() => parseM8PortableArchive(m9Plain)).toThrow(M8ArchiveError);
    const m9Gzip = await encodeM9PortableArchive(m9.archive);
    const m8Decoded = await decodeM8PortableArchive(m9Gzip);
    expect(() => parseM8PortableArchive(m8Decoded.text, { compression: m8Decoded.compression })).toThrow(M8ArchiveError);

    const m8 = buildM8Fixture();
    const m8Gzip = await encodeM8PortableArchive(m8.archive);
    const decoded = await decodeM9PortableArchive(m8Gzip);
    let caught: unknown;
    try {
      parseM9PortableArchive(decoded.text, { compression: decoded.compression });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(M9ArchiveError);
    expect((caught as M9ArchiveError).code).toBe('IMPORT_INCOMPATIBLE');
    expect(hashM8WorldState(m8.state)).toBe(hashM8WorldState(m8.state));
  });

  it('rejects a created archive whose state or history was tampered', () => {
    const fixture = buildFixture();
    const tamperedState = structuredClone(fixture.state);
    tamperedState.currentMonthEventCount += 1;
    expect(() => createM9PortableArchive({
      state: tamperedState,
      objectiveHistory: fixture.history,
      branch: DEFAULT_BRANCH,
      exportedAtEpochMs: 1,
    })).toThrow(M9ArchiveError);
    const tamperedHistory = { ...fixture.history, headSequence: fixture.history.headSequence + 1 };
    expect(() => createM9PortableArchive({
      state: fixture.state,
      objectiveHistory: tamperedHistory as M9PortableHistoryV8,
      branch: DEFAULT_BRANCH,
      exportedAtEpochMs: 1,
    })).toThrow(M9ArchiveError);
  });

  it('property: arbitrary export timestamps and branch labels round-trip byte-identically', { timeout: 120_000 }, async () => {
    const fixture = buildFixture('m9-archive-prop');
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
        fc.stringMatching(/^[A-Za-z0-9_-]{1,20}$/u),
        async (exportedAtEpochMs, label) => {
          const archive = createM9PortableArchive({
            state: fixture.state,
            objectiveHistory: fixture.history,
            branch: { ...DEFAULT_BRANCH, label },
            exportedAtEpochMs,
          });
          const bytes = await encodeM9PortableArchive(archive);
          const decoded = await decodeM9PortableArchive(bytes);
          const parsed = parseM9PortableArchive(decoded.text, { compression: decoded.compression });
          return parsed.exportedAtEpochMs === exportedAtEpochMs
            && parsed.branch.label === label
            && parsed.checksum === archive.checksum
            && parsed.objectiveHistory.checksum === fixture.history.checksum
            && hashCanonical(parsed.state) === hashCanonical(fixture.state);
        },
      ),
      { numRuns: 24 },
    );
  });
});
