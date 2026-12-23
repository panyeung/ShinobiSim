import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ArchiveError, SAVE_FORMAT } from '../../src/persistence/archive';
import { parseM7PortableArchive } from '../../src/persistence/m7Archive';
import {
  createM8PortableArchive,
  decodeM8PortableArchive,
  m8PortableArchiveContents,
  parseM8PortableArchive,
} from '../../src/persistence/m8Archive';
import {
  migrateM0ArchiveToM8,
  migrateM1ArchiveToM8,
  migrateM2SourceToM8,
  migrateM3PortableWorldToM8,
  migrateM4PortableWorldToM8,
  migrateM5PortableWorldToM8,
  migrateM6PortableWorldToM8,
  migrateM7PortableWorldToM8,
} from '../../src/persistence/m8Migration';
import { validateM0Archive } from '../../src/persistence/legacyM0';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { executeCommand } from '../../src/simulation/core/engine';
import { hashCanonical } from '../../src/simulation/core/hash';
import { deriveStableId } from '../../src/simulation/core/ids';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { hashM8WorldState } from '../../src/simulation/core/m8State';
import {
  M8_ENGINE_VERSION,
  M8_PORTABLE_OUTER_FORMAT_VERSION,
  M8_SCHEMA_VERSION,
} from '../../src/simulation/core/m8Types';
import { createM1Registry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';

const M8_REGISTRY = createM8ContentRegistry();

interface OldChainPin {
  readonly inputSha256?: string;
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
  readonly hashM8WorldState: string;
}

interface OldFixturePin {
  readonly seed: string;
  readonly monthsAdvanced: number;
  readonly exportedAtEpochMs: number;
  readonly sha256: string;
  readonly hashM8WorldState: string;
  readonly checksum?: string;
  readonly eventCount?: number;
  readonly hashM5WorldState?: string;
  readonly hashM6WorldState?: string;
  readonly hashM7WorldState?: string;
  readonly institutionCount?: number;
  readonly knowledgeChangeCount?: number;
  readonly ruinExplorationCount?: number;
  readonly transferredArtifactCount?: number;
  readonly activePactCount?: number;
  readonly awakenedCount?: number;
}

interface M8FixturePin {
  readonly seed: string;
  readonly monthsAdvanced: number;
  readonly exportedAtEpochMs: number;
  readonly sha256: string;
  readonly hashM8WorldState: string;
  readonly checksum: string;
  readonly eventCount: number;
  readonly historicalSelectionCount: number;
  readonly ruinCount: number;
  readonly creatureCount: number;
  readonly artifactCount: number;
}

interface CompatExpected {
  readonly chains: {
    readonly 'm0-fixture': OldChainPin;
    readonly 'm1-fixture': OldChainPin;
    readonly 'm2-source': OldChainPin & { readonly seed: string; readonly months: number };
    readonly 'm3-portable': OldChainPin;
    readonly 'm4-portable': OldChainPin;
    readonly 'm7-portable': { readonly hashM8WorldState: string };
  };
  readonly fixtures: {
    readonly 'm3-portable-archive.json': OldFixturePin;
    readonly 'm4-portable-archive.json': OldFixturePin;
    readonly 'm5-portable-archive.json': OldFixturePin;
    readonly 'm6-portable-archive.json': OldFixturePin;
    readonly 'm7-portable-archive.json': OldFixturePin;
    readonly 'm8-portable-archive.json': M8FixturePin;
  };
}

/**
 * Frozen M0–M7 values copied verbatim from the pre-M8 `compat-expected.json`.
 * The M8 extension may only add `hashM8WorldState` keys; every old key value
 * (hashes, migration ids, event counts, fixture sha256s) must stay identical.
 */
const FROZEN_OLD_CHAIN_KEYS = {
  'm0-fixture': {
    inputSha256: '3b795c8e230e575c4402959f432e9ced2e14e1010ec1c40fae35384b02e67c2f',
    hashM5WorldState: 'sha256:6832b759227159f66109b0fabc24e02b60f9d6d6b80dcfa42e258a768099f6f0',
    migrationId: '6c885a73ba24a7f8026377b432e87b1bda5de3afa9cac5bb6d83e4e80379749d',
    eventCount: 10,
    hashM6WorldState: 'sha256:46d91a6a57472e763e78ff5943e5d65696412f4687879ed54081f68cf871415b',
    hashM7WorldState: 'sha256:24db872b53809fbfc89335e5a6d3f251872f194ab912f09e059d29d5db3ac9c8',
  },
  'm1-fixture': {
    inputSha256: '301dafd77c662f96451948959a1b55191a61f10c5fbdcff65361e8044ddc1018',
    hashM5WorldState: 'sha256:5d72245fe4adcf0dfcf46cb03567ba6f2a3d12d3da5c19421cc6596486adac38',
    migrationId: 'ac8be514c93871b5051fc399d4cca9be010b993478d9f73f5f3d15e90f7c0dbc',
    eventCount: 7,
    hashM6WorldState: 'sha256:5692f746f8288a1f3cec03ee8eda84aecc20ace04835bd09edd4637c82718a2c',
    hashM7WorldState: 'sha256:5841c0338ee898ff20cdde0cca44c434509ff9be89d93a607c76db135026aaee',
  },
  'm2-source': {
    seed: 'compat-m2-1',
    months: 3,
    hashM5WorldState: 'sha256:4331dffd889d423d51c1b48b6dd56a64cd185e70b756d9ff8609d05e44aa3633',
    migrationId: '81d17d2962faaa58d62b4444293db5bb934182e9c685a68899f62748db661c71',
    eventCount: 26,
    hashM6WorldState: 'sha256:832eec828aaca7020bedb405c5b38edb7d222bb472552b5adf121b230c278f2e',
    hashM7WorldState: 'sha256:c8ed462808b26a8144ae22a6bab647c4ab0e94f303f283aac8a3b70f050caf53',
  },
  'm3-portable': {
    hashM5WorldState: 'sha256:1c9cc8a210f6b1c78578ea5b3bd0054e20bca7ad403341f9b6744e8ea8fd387e',
    migrationId: '2de8516c47ca854b58dc57d70eefe4570e1acccf4e95d1a4113ba02c44ae18d3',
    eventCount: 58,
    hashM6WorldState: 'sha256:0cbd55220100fa3155c30726fdebb75a53e7b7aa6c0b8b1c70130188f54e0bef',
    hashM7WorldState: 'sha256:1e8f0feaf65f4256b523d3de55ff131ebb58e2878ba8c930f71b06bbeb96134f',
  },
  'm4-portable': {
    hashM5WorldState: 'sha256:e90352a83a6fab01d823b29ef1d12fc4ac2c82f5d308bbafeac0698c2e24df03',
    migrationId: '4e0fe54a9f04f2f4a2f72b2e276e0e2ca30214810e90cd01dfe8914f8639fd5b',
    eventCount: 59,
    hashM6WorldState: 'sha256:b242abf68a8626f0ea2232cbdaf465bea13114da13c14dd937a9f32bb36fc3e1',
    hashM7WorldState: 'sha256:cfb4b475490b203f8cedc29eb05f0ff651b98e01d368a831fb5b56bc8e353989',
  },
} as const;

const FROZEN_OLD_FIXTURE_KEYS = {
  'm3-portable-archive.json': {
    seed: 'compat-m3-1',
    monthsAdvanced: 3,
    exportedAtEpochMs: 1700000000000,
    sha256: 'f23910b7fdf24bc8696be86e26f9940a37415ac4ad389790b9624289148bcfa3',
  },
  'm4-portable-archive.json': {
    seed: 'compat-m4-1',
    monthsAdvanced: 3,
    exportedAtEpochMs: 1700000000000,
    sha256: '653aed93a1c3c9384d52c34c20affa5ae47a395084d43b93ef014e90f06f3ea0',
  },
  'm5-portable-archive.json': {
    seed: 'compat-m5-1',
    monthsAdvanced: 3,
    exportedAtEpochMs: 1700000000000,
    sha256: 'd69432004c35f77300ec5d5b9096566e8c3247afa165b9f27f2e17eb5448d44b',
    hashM5WorldState: 'sha256:a3463dbeaf4881507fc43d9d23d88c6301a9f0ad1f37f98af7ee46371b4bbe9c',
    checksum: 'sha256:a3463dbeaf4881507fc43d9d23d88c6301a9f0ad1f37f98af7ee46371b4bbe9c',
    eventCount: 524,
    hashM6WorldState: 'sha256:da4b474e294f15b4217eb0d2391b8ef278e20877a0b9db317131f5659268988e',
    hashM7WorldState: 'sha256:f0dea2f85fe39b9b3f82a49bb9feb95f000729d976b56b18c671666137e64771',
  },
  'm6-portable-archive.json': {
    seed: 'compat-m6-1',
    monthsAdvanced: 36,
    exportedAtEpochMs: 1700000000000,
    sha256: 'da351043934bea46e119180366433a1d4f46870dd60862c0b7461b5078ce2e6f',
    hashM6WorldState: 'sha256:e5eda8a86ecc0b0e83c917e7e0ba20ee2b3d93da7496f806a7d90412aa0b4e1f',
    checksum: 'sha256:e5eda8a86ecc0b0e83c917e7e0ba20ee2b3d93da7496f806a7d90412aa0b4e1f',
    eventCount: 5961,
    institutionCount: 7,
    knowledgeChangeCount: 25,
    hashM7WorldState: 'sha256:f058163aae32dca61a91efc06066800c91c83706f1127c44020854956fbfd954',
  },
  'm7-portable-archive.json': {
    seed: 'compat-m7-6',
    monthsAdvanced: 36,
    exportedAtEpochMs: 1700000000000,
    sha256: '5781c71d182699fb8c1b2e17e62bfdc6b14ddbdf0501ebe7cdf74af885927d00',
    hashM7WorldState: 'sha256:a59737a9f78df0c3e189bb0e8aea512cb2fe68333f4faef2bf93411b88ff2b4c',
    checksum: 'sha256:a59737a9f78df0c3e189bb0e8aea512cb2fe68333f4faef2bf93411b88ff2b4c',
    eventCount: 6132,
    ruinExplorationCount: 6,
    transferredArtifactCount: 1,
    activePactCount: 1,
    awakenedCount: 2,
  },
} as const;

function readFixtureBytes(name: string): Uint8Array {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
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
  // Mirrors tests/tools/m7CompatFixtures.test.ts: the frozen M1 fixture carries
  // the m1test pack, which the frozen M2->M3 migration refuses.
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
const SHA256_HASH = /^sha256:[0-9a-f]{64}$/;

describe('M8 compatibility fixtures and canary (M8-T-11, M8-P-06, M8-P-08, M8-AC-08, M8-AC-09)', () => {
  it('keeps every old compat-expected key unchanged and adds hashM8WorldState keys', () => {
    for (const [name, frozen] of Object.entries(FROZEN_OLD_CHAIN_KEYS)) {
      expect(EXPECTED.chains[name as keyof typeof FROZEN_OLD_CHAIN_KEYS], `chain ${name} old keys`)
        .toMatchObject(frozen);
      expect(EXPECTED.chains[name as keyof typeof FROZEN_OLD_CHAIN_KEYS].hashM8WorldState, `chain ${name} M8 hash`)
        .toMatch(SHA256_HASH);
    }
    for (const [name, frozen] of Object.entries(FROZEN_OLD_FIXTURE_KEYS)) {
      const entry = EXPECTED.fixtures[name as keyof typeof FROZEN_OLD_FIXTURE_KEYS];
      expect(entry, `fixture ${name} old keys`).toMatchObject(frozen);
      if ('hashM7WorldState' in frozen) {
        expect(entry.hashM8WorldState, `fixture ${name} M8 hash`).toMatch(SHA256_HASH);
      }
    }
    expect(EXPECTED.chains['m7-portable'].hashM8WorldState).toMatch(SHA256_HASH);
    expect(EXPECTED.fixtures['m8-portable-archive.json'].hashM8WorldState).toMatch(SHA256_HASH);
  });

  it('migrates every M0-M7 chain and fixture to its pinned hashM8WorldState', { timeout: 300_000 }, () => {
    const chains = EXPECTED.chains;

    const m0Archive = validateM0Archive(JSON.parse(readFixture('m0-v1-save.json')) as unknown);
    expect(hashM8WorldState(migrateM0ArchiveToM8(m0Archive, { registry: M8_REGISTRY }).state))
      .toBe(chains['m0-fixture'].hashM8WorldState);

    const m1Archive = reBindM1Fixture(JSON.parse(readFixture('m1-v2-save.json')) as Parameters<typeof reBindM1Fixture>[0]);
    validateM1Archive(m1Archive);
    expect(hashM8WorldState(migrateM1ArchiveToM8(m1Archive, { registry: M8_REGISTRY }).state))
      .toBe(chains['m1-fixture'].hashM8WorldState);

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
    expect(hashM8WorldState(migrateM2SourceToM8(normalizeM2Source(m2State, m2State.events), { registry: M8_REGISTRY }).state))
      .toBe(m2Pin.hashM8WorldState);

    expect(hashM8WorldState(migrateM3PortableWorldToM8(readFixture('m3-portable-archive.json'), { registry: M8_REGISTRY }).state))
      .toBe(chains['m3-portable'].hashM8WorldState);
    expect(hashM8WorldState(migrateM4PortableWorldToM8(readFixture('m4-portable-archive.json'), { registry: M8_REGISTRY }).state))
      .toBe(chains['m4-portable'].hashM8WorldState);
    expect(hashM8WorldState(migrateM5PortableWorldToM8(readFixture('m5-portable-archive.json'), { registry: M8_REGISTRY }).state))
      .toBe(EXPECTED.fixtures['m5-portable-archive.json'].hashM8WorldState);
    expect(hashM8WorldState(migrateM6PortableWorldToM8(readFixture('m6-portable-archive.json'), { registry: M8_REGISTRY }).state))
      .toBe(EXPECTED.fixtures['m6-portable-archive.json'].hashM8WorldState);

    const migration = migrateM7PortableWorldToM8(readFixture('m7-portable-archive.json'), { registry: M8_REGISTRY });
    const m8Hash = hashM8WorldState(migration.state);
    expect(m8Hash).toBe(EXPECTED.fixtures['m7-portable-archive.json'].hashM8WorldState);
    expect(m8Hash).toBe(EXPECTED.chains['m7-portable'].hashM8WorldState);
    expect(migration.state.schemaVersion).toBe(M8_SCHEMA_VERSION);
    expect(migration.state.engineVersion).toBe(M8_ENGINE_VERSION);
    expect(migration.state.origin).toBe(`migrated:${migration.migrationId}`);
    expect(migration.marker.payload.sourceEngineVersion).toBe('0.9.0');
    expect(migration.marker.payload.sourceSchemaVersion).toBe(9);
    expect(migration.marker.payload.targetEngineVersion).toBe(M8_ENGINE_VERSION);
    expect(migration.marker.payload.targetSchemaVersion).toBe(M8_SCHEMA_VERSION);
  });

  it('reads the plain M8 v2 canary with a complete event chain, a start selection and non-empty M7 slices', { timeout: 300_000 }, () => {
    const pin = EXPECTED.fixtures['m8-portable-archive.json'];
    const text = readFixture('m8-portable-archive.json');
    expect(sha256(text)).toBe(pin.sha256);

    const parsed = parseM8PortableArchive(text, { compression: 'none' });
    expect(parsed.kind).toBe('m8');
    if (parsed.kind !== 'm8') throw new Error('plain M8 canary did not parse as an M8 archive');
    const archive = parsed.archive;
    expect(archive.format).toBe(SAVE_FORMAT);
    expect(archive.formatVersion).toBe(M8_PORTABLE_OUTER_FORMAT_VERSION);
    expect(archive.compression).toBe('none');
    expect(archive.engineVersion).toBe(M8_ENGINE_VERSION);
    expect(archive.state.schemaVersion).toBe(M8_SCHEMA_VERSION);
    expect(archive.engineVersion).toBe('0.10.0');
    expect(archive.state.engineVersion).toBe('0.10.0');
    expect(archive.branch.branchId).toBe('main');
    expect(archive.branch.parentBranchId).toBeNull();
    expect(archive.branch.forkRevision).toBeNull();
    expect(archive.exportedAtEpochMs).toBe(pin.exportedAtEpochMs);
    expect(archive.state.seed).toBe(pin.seed);
    expect(archive.state.clock.monthIndex).toBe(pin.monthsAdvanced);
    expect(archive.state.clock.monthIndex).toBeGreaterThanOrEqual(36);

    expect(hashM8WorldState(archive.state)).toBe(pin.hashM8WorldState);
    expect(hashCanonical(archive.state)).toBe(pin.checksum);
    expect(archive.checksum).toBe(pin.checksum);
    expect(archive.contentManifestHash).toBe(archive.state.content.hash);

    const contents = m8PortableArchiveContents(archive);
    const events = contents.objectiveEvents;
    expect(events).toHaveLength(pin.eventCount);
    expect(archive.objectiveHistory.headSequence).toBe(pin.eventCount);
    expect(archive.objectiveHistory.events).toHaveLength(pin.eventCount);
    const ids = events.map((event) => event.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(events.map((event) => event.sequence)).toEqual(
      Array.from({ length: pin.eventCount }, (_, index) => index + 1),
    );
    expect(contents.state.events).toEqual(events.slice(-contents.state.events.length));
    const v8Markers = events.filter((event) => event.type === 'world_upgraded'
      && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 8);
    expect(v8Markers).toHaveLength(1);

    const selections = events.filter((event) => event.type === 'historical_start_selected');
    expect(selections).toHaveLength(pin.historicalSelectionCount);
    expect(pin.historicalSelectionCount).toBeGreaterThanOrEqual(1);
    const selection = selections[0] as {
      readonly monthIndex: number;
      readonly budgetClass?: string;
      readonly commandExecutionId?: string | null;
      readonly payload?: Record<string, unknown>;
    };
    expect(selection.monthIndex).toBe(0);
    expect(selection.budgetClass).toBe('public_command');
    expect(typeof selection.commandExecutionId).toBe('string');
    expect(selection.payload?.prehistoryMonths).toBe(0);
    expect(selection.payload?.nextCharacterId).toBe(archive.state.politics.controlledCharacterId);

    // At least one M7 slice is non-empty and pinned.
    expect(archive.state.supernatural.ruins).toHaveLength(pin.ruinCount);
    expect(archive.state.supernatural.creatures).toHaveLength(pin.creatureCount);
    expect(archive.state.supernatural.artifacts).toHaveLength(pin.artifactCount);
    expect(pin.ruinCount).toBeGreaterThanOrEqual(1);
    expect(pin.creatureCount).toBeGreaterThanOrEqual(1);
    expect(pin.artifactCount).toBeGreaterThanOrEqual(1);

    // The real writer reproduces the committed plaintext fixture byte-for-byte.
    const rebuilt = createM8PortableArchive({
      state: contents.state,
      objectiveHistory: contents.history,
      branch: archive.branch,
      exportedAtEpochMs: archive.exportedAtEpochMs,
      compression: 'none',
    });
    expect(JSON.stringify(rebuilt)).toBe(text);
  });

  it('decodes the gzip canary to the same state, history and event chain as the plain v2 fixture', async () => {
    const pin = EXPECTED.fixtures['m8-portable-archive.json'];
    const gzipBytes = readFixtureBytes('m8-portable-archive.json.gz');
    expect(gzipBytes[0]).toBe(0x1f);
    expect(gzipBytes[1]).toBe(0x8b);

    const plain = parseM8PortableArchive(readFixture('m8-portable-archive.json'), { compression: 'none' });
    if (plain.kind !== 'm8') throw new Error('plain M8 canary did not parse as an M8 archive');
    const decoded = await decodeM8PortableArchive(gzipBytes);
    expect(decoded.compression).toBe('gzip');
    const zipped = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
    expect(zipped.kind).toBe('m8');
    if (zipped.kind !== 'm8') throw new Error('gzip M8 canary did not parse as an M8 archive');

    expect(zipped.archive.compression).toBe('gzip');
    expect(zipped.archive.state).toEqual(plain.archive.state);
    expect(zipped.archive.objectiveHistory.events).toEqual(plain.archive.objectiveHistory.events);
    expect(hashM8WorldState(zipped.archive.state)).toBe(pin.hashM8WorldState);
    expect(zipped.archive.checksum).toBe(pin.checksum);
    expect(zipped.archive.state.clock.monthIndex).toBe(pin.monthsAdvanced);
    const events = zipped.archive.objectiveHistory.events;
    expect(new Set(events.map((event) => event.id)).size).toBe(events.length);
  });

  it('frozen M7 reader rejects the M8 plain v2 and gzip canaries; M8 reader routes the M7 v1 fixture to the legacy path', () => {
    const m8Text = readFixture('m8-portable-archive.json');
    const m8Gzip = readFixtureBytes('m8-portable-archive.json.gz');
    expect(codeOf(() => parseM7PortableArchive(m8Text))).toBe('IMPORT_INVALID_FORMAT');
    expect(codeOf(() => parseM7PortableArchive(new TextDecoder().decode(m8Gzip)))).toBe('IMPORT_INVALID_JSON');
    expect(codeOf(() => parseM7PortableArchive(readFixture('m7-portable-archive.json')))).toBe('NO_ERROR');

    const legacy = parseM8PortableArchive(readFixture('m7-portable-archive.json'));
    expect(legacy.kind).toBe('legacy-m7');
  });
});
