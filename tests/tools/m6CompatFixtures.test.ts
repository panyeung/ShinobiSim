import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ArchiveError, parseM3PortableArchive } from '../../src/persistence/archive';
import { parseM4PortableArchive } from '../../src/persistence/m4Archive';
import { parseM5PortableArchive } from '../../src/persistence/m5Archive';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { parseM6PortableArchive } from '../../src/persistence/m6Archive';
import {
  migrateM0ArchiveToM6,
  migrateM1ArchiveToM6,
  migrateM2SourceToM6,
  migrateM3WorldToM6,
  migrateM4WorldToM6,
  migrateM5WorldToM6,
  type M6MigrationResult,
} from '../../src/persistence/m6Migration';
import { createM4Registry, m4Content } from '../../src/simulation/core/m4Content';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { executeCommand } from '../../src/simulation/core/engine';
import { hashCanonical } from '../../src/simulation/core/hash';
import { deriveStableId } from '../../src/simulation/core/ids';
import { hashM6WorldState } from '../../src/simulation/core/m6State';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { createM1Registry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';

const M6_REGISTRY = createM6ContentRegistry();
const M5_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M6_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M6_KNOWLEDGE_CHANGE_TYPES = ['knowledge_invented', 'knowledge_lost', 'knowledge_transmitted'] as const;

interface ChainPin {
  readonly hashM6WorldState: string;
}

interface M6FixturePin {
  readonly seed: string;
  readonly monthsAdvanced: number;
  readonly exportedAtEpochMs: number;
  readonly sha256: string;
  readonly hashM6WorldState: string;
  readonly checksum: string;
  readonly eventCount: number;
  readonly institutionCount: number;
  readonly knowledgeChangeCount: number;
}

interface CompatExpected {
  readonly chains: {
    readonly 'm0-fixture': ChainPin;
    readonly 'm1-fixture': ChainPin;
    readonly 'm2-source': ChainPin & { readonly seed: string; readonly months: number };
    readonly 'm3-portable': ChainPin;
    readonly 'm4-portable': ChainPin;
  };
  readonly fixtures: {
    readonly 'm5-portable-archive.json': ChainPin;
    readonly 'm6-portable-archive.json': M6FixturePin;
  };
}

function readFixture(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

const EXPECTED = JSON.parse(readFixture('compat-expected.json')) as CompatExpected;

function frozenM4OfficeProvinces(): Readonly<Record<string, string>> {
  const registry = createM4Registry();
  const content = m4Content(registry);
  return Object.fromEntries(registry.m3Map().offices.map((office) => {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`Frozen M4 content lacks a province for ${office.officeId}`);
    return [office.officeId, provinceId] as const;
  }));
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
  // Mirrors tests/persistence/m5CompatMigrationPins.test.ts: the frozen M1 fixture
  // carries the m1test pack, which the frozen M2->M3 migration refuses.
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

function expectM6Hash(migration: M6MigrationResult, pin: ChainPin): void {
  expect(hashM6WorldState(migration.state)).toBe(pin.hashM6WorldState);
}

describe('M6 compatibility fixtures and pins (M6-T-12, M6-AC-16)', () => {
  it('[M6-T-12] pins every M0-M4 chain to its absolute M6 world hash', () => {
    const pin = EXPECTED.chains;

    const m0Text = readFixture('m0-v1-save.json');
    expectM6Hash(migrateM0ArchiveToM6(JSON.parse(m0Text) as unknown, { registry: M6_REGISTRY }), pin['m0-fixture']);

    const m1Text = readFixture('m1-v2-save.json');
    const m1Archive = reBindM1Fixture(JSON.parse(m1Text) as Parameters<typeof reBindM1Fixture>[0]);
    validateM1Archive(m1Archive);
    expectM6Hash(migrateM1ArchiveToM6(m1Archive, { registry: M6_REGISTRY }), pin['m1-fixture']);

    const m2Pin = pin['m2-source'];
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
    expectM6Hash(migrateM2SourceToM6(normalizeM2Source(m2State, m2State.events), { registry: M6_REGISTRY }), m2Pin);

    const m3Contents = parseM3PortableArchive(readFixture('m3-portable-archive.json'), createM3MapRegistry());
    expectM6Hash(
      migrateM3WorldToM6(m3Contents.state, m3Contents.objectiveEvents, { registry: M6_REGISTRY }),
      pin['m3-portable'],
    );

    const m4Contents = parseM4PortableArchive(readFixture('m4-portable-archive.json'), {
      officeProvinceById: frozenM4OfficeProvinces(),
    });
    expectM6Hash(
      migrateM4WorldToM6(m4Contents.state, m4Contents.objectiveEvents, { registry: M6_REGISTRY }),
      pin['m4-portable'],
    );
  });

  it('[M6-T-12] migrates the frozen M5 portable fixture to the pinned M6 hash', () => {
    const pin = EXPECTED.fixtures['m5-portable-archive.json'];
    const contents = parseM5PortableArchive(readFixture('m5-portable-archive.json'), M5_OPTIONS);
    const migration = migrateM5WorldToM6(contents.state, contents.objectiveEvents, { registry: M6_REGISTRY });
    expectM6Hash(migration, pin);
    expect(migration.state.clock.monthIndex).toBe(contents.state.clock.monthIndex);
    expect(migration.state.civics.institutions).toEqual([]);
    expect(migration.state.civics.wars).toEqual([]);
  });

  it('[M6-T-12] reads the frozen M6 forward-compatibility canary with the M6 reader and pins its bytes', () => {
    const pin = EXPECTED.fixtures['m6-portable-archive.json'];
    const text = readFixture('m6-portable-archive.json');
    expect(sha256(text)).toBe(pin.sha256);
    const contents = parseM6PortableArchive(text, M6_OPTIONS);
    expect(hashM6WorldState(contents.state)).toBe(pin.hashM6WorldState);
    expect(hashCanonical(contents.state)).toBe(pin.checksum);
    expect(contents.objectiveEvents).toHaveLength(pin.eventCount);
    expect(contents.state.clock.monthIndex).toBe(pin.monthsAdvanced);
    expect(contents.state.clock.monthIndex).toBeGreaterThanOrEqual(36);
    expect(contents.state.seed).toBe(pin.seed);
    expect(contents.state.civics.institutions.length).toBe(pin.institutionCount);
    expect(pin.institutionCount).toBeGreaterThanOrEqual(1);
    const knowledgeChanges = contents.objectiveEvents.filter((event) =>
      (M6_KNOWLEDGE_CHANGE_TYPES as readonly string[]).includes(event.type)).length;
    expect(knowledgeChanges).toBe(pin.knowledgeChangeCount);
    expect(pin.knowledgeChangeCount).toBeGreaterThanOrEqual(1);
  });

  it('[M6-T-12] rejects the frozen M6 canary with the frozen M5 reader', () => {
    const text = readFixture('m6-portable-archive.json');
    let caught: unknown;
    try {
      parseM5PortableArchive(text, M5_OPTIONS);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ArchiveError);
    expect((caught as ArchiveError).code).toBe('IMPORT_INCOMPATIBLE');
  });
});
