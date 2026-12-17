import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseM3PortableArchive } from '../../src/persistence/archive';
import {
  parseM4PortableArchive,
  validateM4ArchiveState,
} from '../../src/persistence/m4Archive';
import { createM4World, migrateM3WorldToM4 } from '../../src/persistence/m4Migration';
import {
  parseM5PortableArchive,
  validateM5ArchiveState,
} from '../../src/persistence/m5Archive';
import {
  migrateM0ArchiveToM5,
  migrateM1ArchiveToM5,
  migrateM2SourceToM5,
  migrateM3WorldToM5,
  migrateM4WorldToM5,
  type M5MigrationResult,
} from '../../src/persistence/m5Migration';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { executeCommand } from '../../src/simulation/core/engine';
import { hashCanonical } from '../../src/simulation/core/hash';
import { deriveStableId } from '../../src/simulation/core/ids';
import { createM4Registry, m4Content } from '../../src/simulation/core/m4Content';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { M5_OFFICE_PROVINCE_BY_ID, hashM5WorldState } from '../../src/simulation/core/m5State';
import { createM3MapRegistry, createM1Registry } from '../../src/simulation/core/registry';
import { createM3World, createWorld } from '../../src/simulation/core/state';

const REGISTRY = createM5ContentRegistry();
const OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

interface ChainPin {
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
}

interface FixturePin {
  readonly seed: string;
  readonly monthsAdvanced: number;
  readonly exportedAtEpochMs: number;
  readonly sha256: string;
}

interface CompatExpected {
  readonly schema: string;
  readonly chains: {
    readonly 'm0-fixture': ChainPin & { readonly inputSha256: string };
    readonly 'm1-fixture': ChainPin & { readonly inputSha256: string };
    readonly 'm2-source': ChainPin & { readonly seed: string; readonly months: number };
    readonly 'm3-portable': ChainPin;
    readonly 'm4-portable': ChainPin;
  };
  readonly fixtures: {
    readonly 'm3-portable-archive.json': FixturePin;
    readonly 'm4-portable-archive.json': FixturePin;
    readonly 'm5-portable-archive.json': FixturePin & {
      readonly hashM5WorldState: string;
      readonly checksum: string;
      readonly eventCount: number;
    };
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

function expectChainPin(migration: M5MigrationResult, pin: ChainPin): void {
  expect(hashM5WorldState(migration.state)).toBe(pin.hashM5WorldState);
  expect(migration.migrationId).toBe(pin.migrationId);
  expect(migration.history.events.length).toBe(pin.eventCount);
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
  // Mirrors tests/persistence/m5Migration.test.ts: the frozen M1 fixture carries
  // the m1test pack, which the frozen M2->M3 migration refuses. Re-bind the same
  // state/events to the production M1 registry manifest.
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

describe('M5 compatibility pins (C-01, C-02, C-06)', () => {
  it('[C-01] pins the M0 fixture, M1 fixture, M2 source, M3 and M4 migration chains to absolute M5 results', () => {
    const pin = EXPECTED.chains;

    const m0Text = readFixture('m0-v1-save.json');
    expect(sha256(m0Text)).toBe(pin['m0-fixture'].inputSha256);
    expectChainPin(
      migrateM0ArchiveToM5(JSON.parse(m0Text) as unknown, { registry: REGISTRY }),
      pin['m0-fixture'],
    );

    const m1Text = readFixture('m1-v2-save.json');
    expect(sha256(m1Text)).toBe(pin['m1-fixture'].inputSha256);
    const m1Archive = reBindM1Fixture(JSON.parse(m1Text) as Parameters<typeof reBindM1Fixture>[0]);
    validateM1Archive(m1Archive);
    expectChainPin(
      migrateM1ArchiveToM5(m1Archive, { registry: REGISTRY }),
      pin['m1-fixture'],
    );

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
    expectChainPin(
      migrateM2SourceToM5(normalizeM2Source(m2State, m2State.events), { registry: REGISTRY }),
      m2Pin,
    );

    const m3Contents = parseM3PortableArchive(readFixture('m3-portable-archive.json'), createM3MapRegistry());
    expectChainPin(
      migrateM3WorldToM5(m3Contents.state, m3Contents.objectiveEvents, { registry: REGISTRY }),
      pin['m3-portable'],
    );

    const m4Contents = parseM4PortableArchive(readFixture('m4-portable-archive.json'), {
      officeProvinceById: frozenM4OfficeProvinces(),
    });
    expectChainPin(
      migrateM4WorldToM5(m4Contents.state, m4Contents.objectiveEvents, { registry: REGISTRY }),
      pin['m4-portable'],
    );
  });

  it('[C-02] keeps frozen M3 portable bytes readable and migrating to the pinned M5 result', () => {
    const text = readFixture('m3-portable-archive.json');
    expect(sha256(text)).toBe(EXPECTED.fixtures['m3-portable-archive.json'].sha256);
    const contents = parseM3PortableArchive(text, createM3MapRegistry());
    const migration = migrateM3WorldToM5(contents.state, contents.objectiveEvents, { registry: REGISTRY });
    expectChainPin(migration, EXPECTED.chains['m3-portable']);
  });

  it('[C-02] keeps frozen M4 portable bytes readable and migrating to the pinned M5 result', () => {
    const text = readFixture('m4-portable-archive.json');
    expect(sha256(text)).toBe(EXPECTED.fixtures['m4-portable-archive.json'].sha256);
    const contents = parseM4PortableArchive(text, { officeProvinceById: frozenM4OfficeProvinces() });
    const migration = migrateM4WorldToM5(contents.state, contents.objectiveEvents, { registry: REGISTRY });
    expectChainPin(migration, EXPECTED.chains['m4-portable']);
  });

  it('[C-02] reads the frozen M5 forward-compatibility canary at its pinned bytes and state hash', () => {
    const pin = EXPECTED.fixtures['m5-portable-archive.json'];
    const text = readFixture('m5-portable-archive.json');
    expect(sha256(text)).toBe(pin.sha256);
    const contents = parseM5PortableArchive(text, OPTIONS);
    expect(hashM5WorldState(contents.state)).toBe(pin.hashM5WorldState);
    expect(hashCanonical(contents.state)).toBe(pin.checksum);
    expect(contents.objectiveEvents).toHaveLength(pin.eventCount);
  });

  it('[C-06] accepts the M3->M4 and M4->M5 adjacent migration outputs with each generation validator', () => {
    const m3State = createM3World({ seed: 'compat-adjacent-m3', registry: createM3MapRegistry() });
    const m3ToM4 = migrateM3WorldToM4(m3State, m3State.events, { registry: createM4Registry() });
    const validatedM4 = validateM4ArchiveState(m3ToM4.state, m3ToM4.history, {
      officeProvinceById: frozenM4OfficeProvinces(),
    });
    expect(validatedM4.worldId).toBe(m3ToM4.state.worldId);
    expect(validatedM4.schemaVersion).toBe(6);

    const m4ToM5 = migrateM4WorldToM5(m3ToM4.state, m3ToM4.history.events, { registry: REGISTRY });
    const validatedM5 = validateM5ArchiveState(m4ToM5.state, m4ToM5.history, OPTIONS);
    expect(validatedM5.worldId).toBe(m4ToM5.state.worldId);
    expect(validatedM5.schemaVersion).toBe(7);

    const nativeM4 = createM4World({ seed: 'compat-adjacent-m4', registry: createM4Registry() });
    const nativeToM5 = migrateM4WorldToM5(nativeM4, nativeM4.events, { registry: REGISTRY });
    expect(validateM5ArchiveState(nativeToM5.state, nativeToM5.history, OPTIONS).worldId)
      .toBe(nativeToM5.state.worldId);
  });
});
