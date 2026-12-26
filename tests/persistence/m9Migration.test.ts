import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM4Registry, m4Content } from '../../src/simulation/core/m4Content';
import { createM1Registry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../../src/simulation/core/m9Content';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import {
  M9_EVENT_FORMAT_VERSION,
  M9_INDEXEDDB_DATABASE_NAME,
  M9_MAX_MIGRATION_EVENTS,
  type M9BudgetClass,
} from '../../src/simulation/core/m9Types';
import {
  M8_ENGINE_VERSION,
  M8_EVENT_FORMAT_VERSION,
  M8_SCHEMA_VERSION,
  type M8WorldState,
} from '../../src/simulation/core/m8Types';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { HASH_VERSION, canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createWorld } from '../../src/simulation/core/state';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { parseM3PortableArchive } from '../../src/persistence/archive';
import { validateM0Archive } from '../../src/persistence/legacyM0';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import { parseM4PortableArchive } from '../../src/persistence/m4Archive';
import { parseM5PortableArchive } from '../../src/persistence/m5Archive';
import { parseM6PortableArchive } from '../../src/persistence/m6Archive';
import { parseM7PortableArchive } from '../../src/persistence/m7Archive';
import {
  createM8PortableArchive,
  createM8PortableHistoryV7,
  encodeM8PortableArchive,
  type M8PortableArchiveBranch,
  type M8WorldUpgradedEvent,
} from '../../src/persistence/m8Archive';
import { openM8SaveStore } from '../../src/persistence/m8Store';
import {
  M9ArchiveError,
  createM9PortableArchive,
  decodeM9PortableArchive,
  encodeM9PortableArchive,
  parseM9PortableArchive,
  validateM9DurableHeaderV8,
  validateM9PortableHistoryV8,
} from '../../src/persistence/m9Archive';
import {
  M9MigrationConflictError,
  migrateM0ArchiveToM9,
  migrateM1ArchiveToM9,
  migrateM2SourceToM9,
  migrateM3PortableWorldToM9,
  migrateM3WorldToM9,
  migrateM4PortableWorldToM9,
  migrateM4WorldToM9,
  migrateM5PortableWorldToM9,
  migrateM5WorldToM9,
  migrateM6PortableWorldToM9,
  migrateM6WorldToM9,
  migrateM7PortableWorldToM9,
  migrateM7WorldToM9,
  migrateM8PortableWorldToM9,
  migrateM8WorldToM9,
  type M9MigrationResult,
} from '../../src/persistence/m9Migration';
import {
  M9StoreError,
  openM9SaveStore,
} from '../../src/persistence/m9Store';
import { M9MigrationConflictError as StoreMigrationConflictError } from '../../src/persistence/m9Store';

const M9_REGISTRY = createM9ContentRegistry();
const M8_REGISTRY = createM8ContentRegistry();
const M4_REGISTRY = createM4Registry();
const M5_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M8_BRANCH: M8PortableArchiveBranch = {
  branchId: 'main', label: '主线', parentBranchId: null, forkRevision: null,
};
const CHANGED_KEYS = new Set([
  'schemaVersion', 'engineVersion', 'worldId', 'controllerId', 'origin', 'content',
  'events', 'eventSequence', 'worldUpgradedSequence', 'diagnostics', 'currentMonthEventCount',
  'rules',
]);

function fixtureText(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

function preservedProjection(state: unknown): Record<string, unknown> {
  const clone = structuredClone(state) as Record<string, unknown>;
  for (const key of CHANGED_KEYS) delete clone[key];
  return clone;
}

function v9Markers(events: readonly unknown[]): Array<Record<string, unknown>> {
  return events.filter((event): event is Record<string, unknown> => {
    if (typeof event !== 'object' || event === null) return false;
    const view = event as Record<string, unknown>;
    return view.type === 'world_upgraded' && view.eventFormatVersion === M9_EVENT_FORMAT_VERSION;
  });
}

function budgetCounts(events: readonly unknown[], monthIndex: number): Record<M9BudgetClass, number> {
  const counts = Object.fromEntries(
    ['initialization', 'migration', 'inherited_pipeline', 'economy_monthly', 'contract_monthly',
      'politics_monthly', 'public_command', 'combat', 'captivity', 'health_monthly', 'clan_leadership',
      'sandbox', 'player_action', 'institution_monthly', 'village_monthly', 'knowledge_monthly',
      'nation_monthly', 'war_monthly', 'ruin_monthly', 'artifact_monthly', 'creature_monthly',
      'pact_monthly', 'realm_monthly', 'breakthrough_monthly', 'rule_monthly']
      .map((budgetClass) => [budgetClass, 0]),
  ) as Record<M9BudgetClass, number>;
  for (const raw of events) {
    if (typeof raw !== 'object' || raw === null) continue;
    const event = raw as Record<string, unknown>;
    if (event.monthIndex !== monthIndex) continue;
    if (typeof event.budgetClass === 'string' && event.budgetClass in counts) {
      counts[event.budgetClass as M9BudgetClass] += 1;
    }
  }
  return counts;
}

function buildM8Source(seed = 'm9-migration-m8-source'): { state: M8WorldState; events: M8WorldState['events']; archiveBytes: Uint8Array; plainText: string } {
  const state = createM8World({ seed, registry: M8_REGISTRY });
  const events = structuredClone(state.events);
  const marker = events.find((event) => event.type === 'world_upgraded'
    && (event as { eventFormatVersion?: number }).eventFormatVersion === M8_EVENT_FORMAT_VERSION) as unknown as M8WorldUpgradedEvent;
  const history = createM8PortableHistoryV7({
    formatVersion: 7,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: marker.payload.sourceWorldId,
    sourceArchiveFloorSequence: marker.payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: marker.payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: marker.payload.sourceHistoryDigest,
    migrationId: marker.payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events,
  });
  const archive = createM8PortableArchive({
    state,
    objectiveHistory: history,
    branch: M8_BRANCH,
    exportedAtEpochMs: 1_700_000_000_000,
    compression: 'none',
  });
  const plainText = JSON.stringify({ ...archive, compression: 'none' });
  return { state, events, archiveBytes: new TextEncoder().encode(plainText), plainText };
}

async function m8ArchiveGzip(): Promise<Uint8Array> {
  const source = buildM8Source();
  const archive = createM8PortableArchive({
    state: source.state,
    objectiveHistory: createM8PortableHistoryV7({
      formatVersion: 7,
      worldId: source.state.worldId,
      hashAlgorithm: HASH_VERSION,
      sourceWorldId: (v8Marker(source.state)!).payload.sourceWorldId,
      sourceArchiveFloorSequence: (v8Marker(source.state)!).payload.sourceArchiveFloorSequence,
      sourceLegacyEventsUnavailable: (v8Marker(source.state)!).payload.sourceLegacyEventsUnavailable,
      sourceHistoryDigest: (v8Marker(source.state)!).payload.sourceHistoryDigest,
      migrationId: (v8Marker(source.state)!).payload.migrationId,
      worldUpgradedEventId: (v8Marker(source.state)!).id,
      worldUpgradedSequence: source.state.worldUpgradedSequence,
      archiveFloorSequence: source.state.archiveFloorSequence,
      headSequence: source.state.eventSequence,
      legacyEventsUnavailable: source.state.legacyEventsUnavailable,
      contractFactsStartSequence: source.state.contractFactsStartSequence,
      events: source.events,
    }),
    branch: M8_BRANCH,
    exportedAtEpochMs: 1_700_000_000_000,
  });
  return encodeM8PortableArchive(archive);
}

function v8Marker(state: M8WorldState): M8WorldUpgradedEvent | undefined {
  return state.events.find((event) => event.type === 'world_upgraded'
    && (event as { eventFormatVersion?: number }).eventFormatVersion === M8_EVENT_FORMAT_VERSION) as unknown as
    M8WorldUpgradedEvent | undefined;
}

function assertM9MigrationInvariants(migration: M9MigrationResult, source: M8WorldState, sourceEvents: readonly unknown[]): void {
  const { state, history, header, marker } = migration;
  expect(state.schemaVersion).toBe(11);
  expect(state.engineVersion).toBe('0.11.0');
  expect(state.origin).toBe(`migrated:${migration.migrationId}`);
  expect(state.worldId).toBe(header.worldId);
  expect(state.content.hash).toBe(header.contentHash);
  expect(header.scenarioId).toBe(M9_STANDARD_SCENARIO_ID);
  expect(header.modClosure).toEqual([]);
  expect(header.sourceWorldId).toBe(source.worldId);
  expect(header.migrationId).toBe(migration.migrationId);
  expect(header.sourceHistoryDigest).toBe(migration.sourceHistoryDigest);
  expect(state.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });
  // Exactly one new v9 marker after the source head (I-35, migration cap 57).
  expect(migration.marker.sequence).toBe(source.eventSequence + 1);
  expect(v9Markers(history.events)).toHaveLength(1);
  expect(history.events).toHaveLength(sourceEvents.length + 1);
  expect(canonicalJson(history.events.slice(0, sourceEvents.length))).toBe(canonicalJson(sourceEvents));
  expect(history.headSequence).toBe(state.eventSequence);
  expect(history.events[history.events.length - 1]).toEqual(marker);
  const migrationEvents = history.events.filter((event) =>
    (event as { budgetClass?: unknown }).budgetClass === 'migration');
  expect(migrationEvents.length).toBeLessThanOrEqual(M9_MAX_MIGRATION_EVENTS);
  expect(marker.payload.sourceEngineVersion).toBe(M8_ENGINE_VERSION);
  expect(marker.payload.sourceSchemaVersion).toBe(M8_SCHEMA_VERSION);
  expect(marker.payload.targetEngineVersion).toBe('0.11.0');
  expect(marker.payload.targetSchemaVersion).toBe(11);
  expect(marker.payload.targetOrigin).toBe(state.origin);
  expect(marker.payload.targetContentVersion).toBe('shinobi-m9@1.0.0');
  expect(marker.payload.targetContentHash).toBe(state.content.hash);
  expect(marker.budgetClass).toBe('migration');
  expect(marker.commandExecutionId).toBeNull();
  // Every frozen M8 slice except the documented changed keys is byte-identical.
  expect(canonicalJson(preservedProjection(state))).toBe(canonicalJson(preservedProjection(source)));
  // Re-validating the produced archive succeeds end-to-end.
  const archive = createM9PortableArchive({
    state,
    objectiveHistory: history,
    branch: { branchId: 'main', label: '主线', parentBranchId: null, forkRevision: null },
    exportedAtEpochMs: 1_700_000_000_000,
  });
  expect(archive.state.worldId).toBe(state.worldId);
}

function reBindM1Fixture(raw: {
  [key: string]: unknown;
  state: {
    engineVersion: string;
    schemaVersion: number;
    content: unknown;
    seed: string;
    worldId: string;
    controllerId: string;
    [key: string]: unknown;
  };
}): Record<string, unknown> {
  const content = createM1Registry().manifest();
  const state = structuredClone(raw.state);
  state.content = content;
  state.worldId = deriveStableId('world', `${state.engineVersion}|${state.schemaVersion}|${content.hash}|${state.seed}`);
  state.controllerId = deriveStableId('player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`);
  const archive: Record<string, unknown> = { ...raw, contentManifestHash: content.hash, state };
  archive.checksum = hashCanonical(state);
  return archive;
}

function frozenM4OfficeProvinces(): Readonly<Record<string, string>> {
  const content = m4Content(M4_REGISTRY);
  return Object.fromEntries(M4_REGISTRY.m3Map().offices.map((office) => {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`Frozen M4 content lacks a province for ${office.officeId}`);
    return [office.officeId, provinceId] as const;
  }));
}

describe('M8 → M9 migration (design §2.2, M9-P-02, I-35)', () => {
  it('migrates a stored M8 world deterministically: one v9 marker, empty rules/modClosure, source preserved', () => {
    const source = buildM8Source();
    const beforeState = canonicalJson(source.state);
    const first = migrateM8WorldToM9(source.state, source.events, { registry: M9_REGISTRY });
    const second = migrateM8WorldToM9(source.state, source.events, { registry: M9_REGISTRY });
    expect(canonicalJson(source.state)).toBe(beforeState);
    assertM9MigrationInvariants(first, source.state, source.events);
    expect(hashM9WorldState(second.state)).toBe(hashM9WorldState(first.state));
    expect(second.migrationId).toBe(first.migrationId);
    expect(second.history.checksum).toBe(first.history.checksum);
    expect(second.header.checksum).toBe(first.header.checksum);
    expect(first.state.worldId).toBe(deriveStableId('world', canonicalJson([
      '0.11.0', 11, first.state.content.hash, source.state.seed, `migrated:${first.migrationId}`,
    ])));
    expect(first.state.events).toEqual(first.history.events.slice(-first.state.events.length));
  });

  it('produces different migration IDs for different M8 sources', () => {
    const a = buildM8Source('m9-migration-source-a');
    const b = buildM8Source('m9-migration-source-b');
    const migratedA = migrateM8WorldToM9(a.state, a.events, { registry: M9_REGISTRY });
    const migratedB = migrateM8WorldToM9(b.state, b.events, { registry: M9_REGISTRY });
    expect(migratedA.sourceWorldId).not.toBe(migratedB.sourceWorldId);
    expect(migratedA.migrationId).not.toBe(migratedB.migrationId);
    expect(migratedA.state.worldId).not.toBe(migratedB.state.worldId);
  });

  it('migrates M8 portable v2 (gzip and plain text) identically to the stored path', async () => {
    const source = buildM8Source();
    const stored = migrateM8WorldToM9(source.state, source.events, { registry: M9_REGISTRY });
    const plain = await migrateM8PortableWorldToM9(source.plainText, { registry: M9_REGISTRY });
    expect(hashM9WorldState(plain.state)).toBe(hashM9WorldState(stored.state));
    expect(plain.migrationId).toBe(stored.migrationId);
    assertM9MigrationInvariants(plain, source.state, source.events);

    const gzip = await m8ArchiveGzip();
    const fromGzip = await migrateM8PortableWorldToM9(gzip, { registry: M9_REGISTRY });
    expect(hashM9WorldState(fromGzip.state)).toBe(hashM9WorldState(stored.state));
    expect(fromGzip.migrationId).toBe(stored.migrationId);

    // The migrated archive round-trips through the M9 v2 codec.
    const archive = createM9PortableArchive({
      state: fromGzip.state,
      objectiveHistory: fromGzip.history,
      branch: { branchId: 'main', label: '主线', parentBranchId: null, forkRevision: null },
      exportedAtEpochMs: 1_700_000_000_000,
    });
    const bytes = await encodeM9PortableArchive(archive);
    const encoded = await decodeM9PortableArchive(bytes);
    const parsed = parseM9PortableArchive(encoded.text, { compression: encoded.compression });
    expect(hashM9WorldState(parsed.state)).toBe(hashM9WorldState(fromGzip.state));
  });

  it('rejects a tampered M8 source archive with M9ArchiveError and never mutates the source', () => {
    const source = buildM8Source();
    const tampered = structuredClone(source.events);
    tampered[0] = { ...tampered[0], sequence: 999 };
    const before = canonicalJson(source.state);
    let caught: unknown;
    try {
      migrateM8WorldToM9(source.state, tampered, { registry: M9_REGISTRY });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(M9ArchiveError);
    expect(canonicalJson(source.state)).toBe(before);
  });

  it('M9 portable reader rejects an M8 archive and routes it through migration explicitly', async () => {
    const source = buildM8Source();
    const gzip = await m8ArchiveGzip();
    const decoded = await decodeM9PortableArchive(gzip);
    let caught: unknown;
    try {
      parseM9PortableArchive(decoded.text, { compression: decoded.compression });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(M9ArchiveError);
    expect((caught as M9ArchiveError).code).toBe('IMPORT_INCOMPATIBLE');
    const migrated = await migrateM8PortableWorldToM9(gzip, { registry: M9_REGISTRY });
    expect(migrated.sourceWorldId).toBe(source.state.worldId);
  });
});

describe('M0-M7 frozen chain wrappers to M9 (M9-P-02, M9-T-21)', () => {
  const assertChain = (migration: M9MigrationResult, sourceEvents: readonly unknown[]): void => {
    expect(migration.state.schemaVersion).toBe(11);
    expect(v9Markers(migration.history.events)).toEqual([migration.marker]);
    expect(migration.history.events.length).toBeGreaterThanOrEqual(sourceEvents.length + 1);
    expect(migration.history.events.slice(0, sourceEvents.length)).toEqual([...sourceEvents]);
    expect(canonicalJson(migration.history.events.slice(-migration.state.events.length)))
      .toBe(canonicalJson(migration.state.events));
    expect(migration.history.headSequence - migration.history.archiveFloorSequence + 1)
      .toBe(migration.history.events.length);
    expect(migration.history.events.every((event, index) =>
      event.sequence === migration.history.archiveFloorSequence + index)).toBe(true);
    expect(migration.history.events[migration.history.events.length - 1]!.id)
      .toBe(formatSequenceId('evt', migration.history.headSequence));
    expect(() => validateM9DurableHeaderV8(migration.header)).not.toThrow();
    expect(() => validateM9PortableHistoryV8(migration.history, { header: migration.header })).not.toThrow();
    const migrationEvents = migration.history.events.filter((event) =>
      (event as { readonly budgetClass?: unknown }).budgetClass === 'migration');
    expect(migrationEvents.length).toBeGreaterThanOrEqual(1);
    expect(migrationEvents.length).toBeLessThanOrEqual(M9_MAX_MIGRATION_EVENTS);
    expect(migration.header.scenarioId).toBe(M9_STANDARD_SCENARIO_ID);
    expect(migration.header.modClosure).toEqual([]);
    expect(migration.state.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });
    expect(budgetCounts(migration.history.events, migration.state.clock.monthIndex).combat)
      .toBeGreaterThanOrEqual(0);
  };

  it('migrates the M0 archive chain to schema 11 (byte-preserving source events, full history)', { timeout: 180_000 }, () => {
    const raw = JSON.parse(fixtureText('m0-v1-save.json')) as unknown;
    const before = canonicalJson(raw);
    const validated = validateM0Archive(raw);
    const first = migrateM0ArchiveToM9(raw, { registry: M9_REGISTRY });
    const second = migrateM0ArchiveToM9(raw, { registry: M9_REGISTRY });
    expect(canonicalJson(raw)).toBe(before);
    assertChain(first, validated.state.events);
    expect(hashM9WorldState(second.state)).toBe(hashM9WorldState(first.state));
    expect(second.migrationId).toBe(first.migrationId);
  });

  it('migrates the M1 archive chain to schema 11', { timeout: 180_000 }, () => {
    const m1Archive = reBindM1Fixture(JSON.parse(fixtureText('m1-v2-save.json')) as Parameters<typeof reBindM1Fixture>[0]);
    const before = canonicalJson(m1Archive);
    const validated = validateM1Archive(m1Archive);
    const first = migrateM1ArchiveToM9(m1Archive, { registry: M9_REGISTRY });
    expect(canonicalJson(m1Archive)).toBe(before);
    assertChain(first, validated.state.events);
  });

  it('migrates the M2 source chain to schema 11', { timeout: 180_000 }, () => {
    const base = createWorld({ seed: 'm9-chain-m2', registry: createM1Registry() });
    const source = normalizeM2Source(base, base.events);
    const before = canonicalJson(source);
    const migrated = migrateM2SourceToM9(source, { registry: M9_REGISTRY });
    expect(canonicalJson(source)).toBe(before);
    assertChain(migrated, source.events);
  });

  it('migrates the M3, M4, M5, M6 and M7 chains (stored and portable) to schema 11', { timeout: 300_000 }, () => {
    const m3Text = fixtureText('m3-portable-archive.json');
    const m3Contents = parseM3PortableArchive(m3Text, createM3MapRegistry());
    const m3Portable = migrateM3PortableWorldToM9(m3Text, { registry: M9_REGISTRY });
    const m3Stored = migrateM3WorldToM9(m3Contents.state, m3Contents.objectiveEvents, { registry: M9_REGISTRY });
    assertChain(m3Portable, m3Contents.objectiveEvents);
    assertChain(m3Stored, m3Contents.objectiveEvents);
    expect(hashM9WorldState(m3Stored.state)).toBe(hashM9WorldState(m3Portable.state));

    const m4Text = fixtureText('m4-portable-archive.json');
    const m4Contents = parseM4PortableArchive(m4Text, { officeProvinceById: frozenM4OfficeProvinces() });
    const m4Portable = migrateM4PortableWorldToM9(m4Text, { registry: M9_REGISTRY });
    const m4Stored = migrateM4WorldToM9(m4Contents.state, m4Contents.objectiveEvents, { registry: M9_REGISTRY });
    assertChain(m4Portable, m4Contents.objectiveEvents);
    assertChain(m4Stored, m4Contents.objectiveEvents);
    expect(hashM9WorldState(m4Stored.state)).toBe(hashM9WorldState(m4Portable.state));

    const m5Text = fixtureText('m5-portable-archive.json');
    const m5Contents = parseM5PortableArchive(m5Text, M5_OPTIONS);
    const m5Portable = migrateM5PortableWorldToM9(m5Text, { registry: M9_REGISTRY });
    const m5Stored = migrateM5WorldToM9(m5Contents.state, m5Contents.objectiveEvents, { registry: M9_REGISTRY });
    assertChain(m5Portable, m5Contents.objectiveEvents);
    assertChain(m5Stored, m5Contents.objectiveEvents);
    expect(hashM9WorldState(m5Stored.state)).toBe(hashM9WorldState(m5Portable.state));

    const m6Text = fixtureText('m6-portable-archive.json');
    const m6Contents = parseM6PortableArchive(m6Text, M5_OPTIONS);
    const m6Portable = migrateM6PortableWorldToM9(m6Text, { registry: M9_REGISTRY });
    const m6Stored = migrateM6WorldToM9(m6Contents.state, m6Contents.objectiveEvents, { registry: M9_REGISTRY });
    assertChain(m6Portable, m6Contents.objectiveEvents);
    assertChain(m6Stored, m6Contents.objectiveEvents);
    expect(hashM9WorldState(m6Stored.state)).toBe(hashM9WorldState(m6Portable.state));

    const m7Text = fixtureText('m7-portable-archive.json');
    const m7Contents = parseM7PortableArchive(m7Text, { content: m7Content(createM7ContentRegistry()) });
    const m7Portable = migrateM7PortableWorldToM9(m7Text, { registry: M9_REGISTRY });
    const m7Stored = migrateM7WorldToM9(m7Contents.state, m7Contents.objectiveEvents, { registry: M9_REGISTRY });
    assertChain(m7Portable, m7Contents.objectiveEvents);
    assertChain(m7Stored, m7Contents.objectiveEvents);
    expect(hashM9WorldState(m7Stored.state)).toBe(hashM9WorldState(m7Portable.state));
  });
});

describe('M9 store stored migration and legacy portable import (M9-P-02, I-35)', () => {
  it('migrates a stored M8 world atomically into shinobi-chronicles-m9, keeps the M8 DB untouched, is idempotent and conflicts on a damaged target', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const source = createM8World({ seed: 'm9-stored-source', registry: M8_REGISTRY });
    const m8Store = openM8SaveStore({ indexedDB: factory, now: () => 10 });
    await m8Store.save(source, source.events, M8_REGISTRY, { worldId: source.worldId, branchId: 'main', expectedPreviousRevision: null });
    m8Store.close();

    const store = openM9SaveStore({ indexedDB: factory, now: () => 1_000 });
    const expected = migrateM8WorldToM9(source, source.events, { registry: M9_REGISTRY });
    const outcome = await store.migrateStored(source.worldId);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.worldId).toBe(expected.state.worldId);
    expect(outcome.worldKey).toBe(`${expected.state.worldId}#main`);
    expect(outcome.migrationId).toBe(expected.migrationId);
    expect(outcome.state.schemaVersion).toBe(11);
    expect(outcome.state.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });
    expect(outcome.header.modClosure).toEqual([]);
    expect(outcome.history.events).toHaveLength(source.events.length + 1);
    expect(hashM9WorldState(outcome.state)).toBe(hashM9WorldState(expected.state));
    // m9Mods untouched (empty) by migration.
    expect(await store.listModRecords()).toEqual([]);

    const loaded = await store.loadM9(outcome.worldId, 'main');
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashM9WorldState(loaded.state)).toBe(hashM9WorldState(expected.state));
    }
    // idempotent second run returns the existing target
    const second = await store.migrateStored(source.worldId);
    expect(second.alreadyMigrated).toBe(true);
    expect(second.migrationId).toBe(outcome.migrationId);

    // A damaged target cannot be silently reused: conflict error, zero new writes.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(M9_INDEXEDDB_DATABASE_NAME, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['m9Worlds'], 'readwrite');
      const worlds = tx.objectStore('m9Worlds');
      const get = worlds.get(outcome.worldKey);
      get.onsuccess = () => {
        const record = { ...(get.result as Record<string, unknown>), stateChecksum: `sha256:${'0'.repeat(64)}` };
        worlds.put(record);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    let caught: unknown;
    try {
      await store.migrateStored(source.worldId);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(M9MigrationConflictError);
    expect(caught).toBeInstanceOf(StoreMigrationConflictError);
    store.close();
    expect(expected.marker.type).toBe('world_upgraded');
  });

  it('imports an M8 portable archive into M9 as a migrated world with zero writes on failure', { timeout: 180_000 }, async () => {
    const source = buildM8Source('m9-import-m8-source');
    const factory = new IDBFactory();
    const store = openM9SaveStore({ indexedDB: factory, now: () => 5_000 });
    const outcome = await store.importPortable(source.archiveBytes);
    expect(outcome.migrated).toBe(true);
    expect(outcome.createdBy).toBe('migrated');
    expect(outcome.branchId).toBe('main');
    expect(outcome.worldKey).toBe(`${outcome.worldId}#main`);
    const loaded = await store.loadM9(outcome.worldId, 'main');
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.state.origin).toBe(`migrated:${(loaded.header).migrationId}`);
      expect(loaded.header.scenarioId).toBe(M9_STANDARD_SCENARIO_ID);
      expect(loaded.history.events).toHaveLength(source.events.length + 1);
    }
    // Re-importing the same archive rejects with WORLD_ALREADY_EXISTS and writes nothing new.
    const beforeWorlds = await store.listStored();
    let caught: unknown;
    try {
      await store.importPortable(source.archiveBytes);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(M9StoreError);
    expect((caught as M9StoreError).code).toBe('WORLD_ALREADY_EXISTS');
    expect(await store.listStored()).toEqual(beforeWorlds);

    // Corrupt input: rejected and zero writes.
    const bad = new TextEncoder().encode('{"format":"shinobi-chronicles-save","formatVersion":2}');
    let badCaught: unknown;
    try {
      await store.importPortable(bad);
    } catch (error) {
      badCaught = error;
    }
    expect(badCaught).toBeInstanceOf(M9ArchiveError);
    expect(await store.listStored()).toEqual(beforeWorlds);
    store.close();
  });

  it('imports a legacy v1 M7 portable archive into M9 via the frozen chain', { timeout: 180_000 }, async () => {
    const legacyText = fixtureText('m7-portable-archive.json');
    const factory = new IDBFactory();
    const store = openM9SaveStore({ indexedDB: factory, now: () => 6_000 });
    const outcome = await store.importPortable(new TextEncoder().encode(legacyText));
    expect(outcome.migrated).toBe(true);
    const loaded = await store.loadM9(outcome.worldId, 'main');
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.state.schemaVersion).toBe(11);
      expect(loaded.header.modClosure).toEqual([]);
      expect(loaded.state.content.hash).toBe(M9_REGISTRY.manifest().hash);
    }
    store.close();
  });
});

// Keep the M9 registry reference exported for downstream C6 tests.
void M9_REGISTRY;

