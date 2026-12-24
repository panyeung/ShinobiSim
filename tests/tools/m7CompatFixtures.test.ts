import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ArchiveError, parseM3PortableArchive } from '../../src/persistence/archive';
import { parseM5PortableArchive } from '../../src/persistence/m5Archive';
import { parseM6PortableArchive } from '../../src/persistence/m6Archive';
import {
  migrateM0ArchiveToM7,
  migrateM1ArchiveToM7,
  migrateM2SourceToM7,
  migrateM3PortableWorldToM7,
  migrateM4PortableWorldToM7,
  migrateM5PortableWorldToM7,
  migrateM6PortableWorldToM7,
  migrateM6WorldToM7,
} from '../../src/persistence/m7Migration';
import {
  createM7PortableArchive,
  parseM7PortableArchive,
  serializeM7PortableArchive,
} from '../../src/persistence/m7Archive';
import { validateM0Archive } from '../../src/persistence/legacyM0';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { executeCommand } from '../../src/simulation/core/engine';
import { hashCanonical } from '../../src/simulation/core/hash';
import { hashM7WorldState } from '../../src/simulation/core/m7State';
import { deriveStableId } from '../../src/simulation/core/ids';
import {
  M7_ENGINE_VERSION,
  M7_EVENT_FORMAT_VERSION,
  M7_MAX_MIGRATION_EVENTS,
  M7_SCHEMA_VERSION,
} from '../../src/simulation/core/m7Types';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { createM1Registry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';

const M7_REGISTRY = createM7ContentRegistry();
const M7_OPTIONS = { content: m7Content(M7_REGISTRY) };
const M6_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

interface M7ChainPin {
  readonly hashM7WorldState: string;
}

interface M6FixturePin {
  readonly sha256: string;
  readonly hashM7WorldState: string;
}

interface M7FixturePin {
  readonly seed: string;
  readonly monthsAdvanced: number;
  readonly exportedAtEpochMs: number;
  readonly sha256: string;
  readonly hashM7WorldState: string;
  readonly checksum: string;
  readonly eventCount: number;
  readonly ruinExplorationCount: number;
  readonly transferredArtifactCount: number;
  readonly activePactCount: number;
  readonly awakenedCount: number;
}

interface CompatExpected {
  readonly chains: {
    readonly 'm0-fixture': M7ChainPin;
    readonly 'm1-fixture': M7ChainPin;
    readonly 'm2-source': M7ChainPin & { readonly seed: string; readonly months: number };
    readonly 'm3-portable': M7ChainPin;
    readonly 'm4-portable': M7ChainPin;
  };
  readonly fixtures: {
    readonly 'm5-portable-archive.json': M7ChainPin;
    readonly 'm6-portable-archive.json': M6FixturePin;
    readonly 'm7-portable-archive.json': M7FixturePin;
  };
}

function readFixture(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof ArchiveError ? error.code : `NON_ARCHIVE:${String(error)}`;
  }
  return 'NO_ERROR';
}

function reBindM1Fixture(raw: {
  engineVersion: string;
  contentManifestHash: string;
  checksum: string;
  state: {
    engineVersion: string;
    schemaVersion: number;
    content: unknown;
    seed: string;
    worldId: string;
    controllerId: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}): Record<string, unknown> {
  // Mirrors tests/tools/m6CompatFixtures.test.ts and tests/persistence/m5CompatMigrationPins.test.ts:
  // the frozen M1 fixture carries the m1test pack, which the frozen M2->M3 migration refuses.
  const content = createM1Registry().manifest();
  const state = structuredClone(raw.state);
  state.content = content;
  state.worldId = deriveStableId('world', `${state.engineVersion}|${state.schemaVersion}|${content.hash}|${state.seed}`);
  state.controllerId = deriveStableId('player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`);
  const archive: Record<string, unknown> = {
    ...raw,
    contentManifestHash: content.hash,
    state,
  };
  archive.checksum = hashCanonical(state);
  return archive;
}

const EXPECTED = JSON.parse(readFixture('compat-expected.json')) as CompatExpected;

describe('M7 compatibility fixtures (M7-T-12, M7-AC-21, M7-AC-22)', () => {
  it('[M8-C9c] keeps the M7 pins intact and carries the additive M8 forward-compat keys', () => {
    const raw = JSON.parse(readFixture('compat-expected.json')) as {
      readonly chains: Readonly<Record<string, { readonly hashM7WorldState?: string; readonly hashM8WorldState?: string }>>;
      readonly fixtures: Readonly<Record<string, { readonly hashM7WorldState?: string; readonly hashM8WorldState?: string }>>;
    };
    for (const chain of ['m0-fixture', 'm1-fixture', 'm2-source', 'm3-portable', 'm4-portable']) {
      expect(raw.chains[chain]?.hashM7WorldState, chain).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(raw.chains[chain]?.hashM8WorldState, chain).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
    expect(raw.chains['m7-portable']?.hashM8WorldState).toMatch(/^sha256:[0-9a-f]{64}$/);
    for (const fixture of ['m5-portable-archive.json', 'm6-portable-archive.json', 'm7-portable-archive.json']) {
      expect(raw.fixtures[fixture]?.hashM7WorldState, fixture).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(raw.fixtures[fixture]?.hashM8WorldState, fixture).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
    expect(raw.fixtures['m8-portable-archive.json']?.hashM8WorldState).toMatch(/^sha256:[0-9a-f]{64}$/);
    // The pre-M8 M7 pins are still the exact values existing M7 assertions rely on.
    expect(raw.fixtures['m7-portable-archive.json']?.hashM7WorldState)
      .toBe('sha256:a59737a9f78df0c3e189bb0e8aea512cb2fe68333f4faef2bf93411b88ff2b4c');
  });

  it('[M7-T-12] migrates the frozen M6 canary to schema 9, preserves its source bytes and exports an M7 archive M7 accepts and frozen M6 rejects', { timeout: 300_000 }, () => {
    const pin = EXPECTED.fixtures['m6-portable-archive.json'];
    const m6Text = readFixture('m6-portable-archive.json');
    expect(sha256(m6Text)).toBe(pin.sha256);
    const parsedM6 = parseM6PortableArchive(m6Text, M6_OPTIONS);
    const migration = migrateM6WorldToM7(parsedM6.state, parsedM6.objectiveEvents, { registry: M7_REGISTRY });
    expect(migration.sourceWorldId).toBe(parsedM6.state.worldId);
    expect(migration.state.schemaVersion).toBe(M7_SCHEMA_VERSION);
    expect(migration.state.engineVersion).toBe(M7_ENGINE_VERSION);
    expect(migration.state.worldId).not.toBe(parsedM6.state.worldId);
    expect(migration.state.civics).toEqual(parsedM6.state.civics);
    expect(migration.history.events.slice(0, parsedM6.objectiveEvents.length)).toEqual(parsedM6.objectiveEvents);
    expect(migration.marker.payload.sourceEngineVersion).toBe('0.8.0');
    expect(migration.marker.payload.sourceSchemaVersion).toBe(8);
    expect(migration.marker.payload.targetEngineVersion).toBe(M7_ENGINE_VERSION);
    expect(migration.marker.payload.targetSchemaVersion).toBe(M7_SCHEMA_VERSION);
    const markerIndex = migration.state.worldUpgradedSequence - migration.state.archiveFloorSequence;
    expect(migration.history.events[markerIndex]).toEqual(migration.marker);
    expect(migration.history.events.filter((event) => event.type === 'world_upgraded'
      && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M7_EVENT_FORMAT_VERSION))
      .toHaveLength(1);
    const priorMigrationEvents = parsedM6.objectiveEvents.filter((event) =>
      (event as { readonly budgetClass?: string }).budgetClass === 'migration').length;
    const migrationEvents = migration.history.events.filter((event) =>
      (event as { readonly budgetClass?: string }).budgetClass === 'migration');
    expect(migrationEvents.length).toBe(priorMigrationEvents + 13);
    expect(migrationEvents.length).toBeLessThanOrEqual(M7_MAX_MIGRATION_EVENTS);
    expect(M7_MAX_MIGRATION_EVENTS).toBe(55);
    const initEvents = migration.history.events.slice(markerIndex + 1);
    expect(initEvents).toHaveLength(12);
    expect(initEvents.map((event) => event.type)).toEqual([
      'ruin_discovered', 'ruin_discovered', 'ruin_discovered', 'ruin_discovered',
      'creature_sighted', 'creature_sighted', 'creature_sighted', 'creature_sighted',
      'artifact_recorded', 'artifact_recorded', 'artifact_recorded', 'artifact_recorded',
    ]);

    const archive = createM7PortableArchive(migration.state, 1_700_000_000_000, migration.history.events, M7_OPTIONS);
    const m7Text = serializeM7PortableArchive(archive);
    const parsedM7 = parseM7PortableArchive(m7Text, M7_OPTIONS);
    expect(parsedM7.state.worldId).toBe(migration.state.worldId);
    expect(hashM7WorldState(parsedM7.state)).toBe(hashM7WorldState(migration.state));
    expect(hashCanonical(parsedM7.state)).toBe(hashCanonical(migration.state));
    expect(parsedM7.objectiveEvents).toEqual(migration.history.events);
    expect(parsedM7.state.civics).toEqual(parsedM6.state.civics);
    expect(parsedM7.state.clock.monthIndex).toBe(parsedM6.state.clock.monthIndex);

    expect(codeOf(() => parseM7PortableArchive(m6Text, M7_OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM6PortableArchive(m7Text, M6_OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM5PortableArchive(m7Text, M6_OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM3PortableArchive(m7Text, createM3MapRegistry()))).toBe('IMPORT_INCOMPATIBLE');
    const m7Bytes = new TextEncoder().encode(m7Text).byteLength;
    expect(codeOf(() => parseM7PortableArchive(m7Text, { ...M7_OPTIONS, maxBytes: m7Bytes - 1 }))).toBe(
      'IMPORT_TOO_LARGE',
    );
    expect(sha256(m6Text)).toBe(pin.sha256);
  });

  it('[M7-T-12] migrates every M0-M6 chain and fixture to its pinned hashM7WorldState', { timeout: 300_000 }, () => {
    const chains = EXPECTED.chains;

    const m0Archive = validateM0Archive(JSON.parse(readFixture('m0-v1-save.json')) as unknown);
    expect(hashM7WorldState(migrateM0ArchiveToM7(m0Archive, { registry: M7_REGISTRY }).state))
      .toBe(chains['m0-fixture'].hashM7WorldState);

    const m1Archive = reBindM1Fixture(JSON.parse(readFixture('m1-v2-save.json')) as Parameters<typeof reBindM1Fixture>[0]);
    validateM1Archive(m1Archive);
    expect(hashM7WorldState(migrateM1ArchiveToM7(m1Archive, { registry: M7_REGISTRY }).state))
      .toBe(chains['m1-fixture'].hashM7WorldState);

    const m2Pin = chains['m2-source'];
    const m2Registry = createM1Registry();
    let m2State = createWorld({ seed: m2Pin.seed, registry: m2Registry });
    for (let month = 1; month <= m2Pin.months; month += 1) {
      const advanced = executeCommand(m2State, {
        commandId: `${m2Pin.seed}-advance-${month}`,
        actorId: m2State.controllerId,
        expectedRevision: m2State.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'none' },
      });
      expect(advanced.result.status).toBe('applied');
      m2State = advanced.state;
    }
    expect(hashM7WorldState(migrateM2SourceToM7(normalizeM2Source(m2State, m2State.events), { registry: M7_REGISTRY }).state))
      .toBe(m2Pin.hashM7WorldState);

    expect(hashM7WorldState(migrateM3PortableWorldToM7(readFixture('m3-portable-archive.json'), { registry: M7_REGISTRY }).state))
      .toBe(chains['m3-portable'].hashM7WorldState);
    expect(hashM7WorldState(migrateM4PortableWorldToM7(readFixture('m4-portable-archive.json'), { registry: M7_REGISTRY }).state))
      .toBe(chains['m4-portable'].hashM7WorldState);
    expect(hashM7WorldState(migrateM5PortableWorldToM7(readFixture('m5-portable-archive.json'), { registry: M7_REGISTRY }).state))
      .toBe(EXPECTED.fixtures['m5-portable-archive.json'].hashM7WorldState);
    expect(hashM7WorldState(migrateM6PortableWorldToM7(readFixture('m6-portable-archive.json'), { registry: M7_REGISTRY }).state))
      .toBe(EXPECTED.fixtures['m6-portable-archive.json'].hashM7WorldState);
  });

  it('[M7-T-12] reads the frozen M7 forward-compatibility canary with its supernatural slice intact and frozen readers reject it', { timeout: 300_000 }, () => {
    const pin = EXPECTED.fixtures['m7-portable-archive.json'];
    const text = readFixture('m7-portable-archive.json');
    expect(sha256(text)).toBe(pin.sha256);
    const contents = parseM7PortableArchive(text, M7_OPTIONS);
    expect(hashM7WorldState(contents.state)).toBe(pin.hashM7WorldState);
    expect(hashCanonical(contents.state)).toBe(pin.checksum);
    expect(contents.objectiveEvents).toHaveLength(pin.eventCount);
    expect(contents.state.clock.monthIndex).toBe(pin.monthsAdvanced);
    expect(contents.state.clock.monthIndex).toBeGreaterThanOrEqual(36);
    expect(contents.state.seed).toBe(pin.seed);

    const explorations = contents.objectiveEvents.filter((event) => event.type === 'ruin_explored').length;
    expect(explorations).toBe(pin.ruinExplorationCount);
    expect(pin.ruinExplorationCount).toBeGreaterThanOrEqual(1);
    const transfers = contents.objectiveEvents.filter((event) =>
      event.type === 'artifact_moved' && (event.payload as { readonly reason?: string }).reason === 'gifted').length;
    expect(transfers).toBe(pin.transferredArtifactCount);
    expect(pin.transferredArtifactCount).toBeGreaterThanOrEqual(1);
    expect(contents.state.supernatural.pacts).toHaveLength(pin.activePactCount);
    expect(pin.activePactCount).toBeGreaterThanOrEqual(1);
    expect(contents.state.supernatural.awakened).toHaveLength(pin.awakenedCount);
    expect(pin.awakenedCount).toBeGreaterThanOrEqual(1);
    expect(contents.state.supernatural.awakened.some((record) => record.status === 'active')).toBe(true);
    const giftedArtifact = contents.state.supernatural.artifacts.find((artifact) =>
      artifact.provenance.some((entry) => entry.kind === 'gifted'));
    expect(giftedArtifact).toBeDefined();
    expect(giftedArtifact!.provenance[0]!.kind).toBe('recorded');

    // Export/import round trip preserves the whole supernatural slice byte-for-byte.
    const archive = createM7PortableArchive(
      contents.state,
      pin.exportedAtEpochMs,
      contents.objectiveEvents,
      M7_OPTIONS,
    );
    expect(`${serializeM7PortableArchive(archive)}\n`).toBe(text);
    const reparsed = parseM7PortableArchive(serializeM7PortableArchive(archive), M7_OPTIONS);
    expect(reparsed.state.supernatural).toEqual(contents.state.supernatural);

    expect(codeOf(() => parseM6PortableArchive(text, M6_OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM5PortableArchive(text, M6_OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM3PortableArchive(text, createM3MapRegistry()))).toBe('IMPORT_INCOMPATIBLE');
  });
});
