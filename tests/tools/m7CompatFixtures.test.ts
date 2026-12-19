import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ArchiveError, parseM3PortableArchive } from '../../src/persistence/archive';
import { parseM5PortableArchive } from '../../src/persistence/m5Archive';
import { parseM6PortableArchive } from '../../src/persistence/m6Archive';
import { migrateM6WorldToM7 } from '../../src/persistence/m7Migration';
import {
  createM7PortableArchive,
  parseM7PortableArchive,
  serializeM7PortableArchive,
} from '../../src/persistence/m7Archive';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { hashCanonical } from '../../src/simulation/core/hash';
import { hashM7WorldState } from '../../src/simulation/core/m7State';
import {
  M7_ENGINE_VERSION,
  M7_EVENT_FORMAT_VERSION,
  M7_MAX_MIGRATION_EVENTS,
  M7_SCHEMA_VERSION,
} from '../../src/simulation/core/m7Types';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { createM3MapRegistry } from '../../src/simulation/core/registry';

const M7_REGISTRY = createM7ContentRegistry();
const M7_OPTIONS = { content: m7Content(M7_REGISTRY) };
const M6_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

interface M6FixturePin {
  readonly sha256: string;
}

interface CompatExpected {
  readonly fixtures: {
    readonly 'm6-portable-archive.json': M6FixturePin;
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

const EXPECTED = JSON.parse(readFixture('compat-expected.json')) as CompatExpected;

describe('M7 compatibility fixtures (M7-T-12, M7-AC-21)', () => {
  it('[M7-T-12] migrates the frozen M6 canary to schema 9, preserves its source bytes and exports an M7 archive M7 accepts and frozen M6 rejects', () => {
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
});
