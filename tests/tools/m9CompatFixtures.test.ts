import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ArchiveError, SAVE_FORMAT } from '../../src/persistence/archive';
import { parseM7PortableArchive } from '../../src/persistence/m7Archive';
import { parseM8PortableArchive } from '../../src/persistence/m8Archive';
import {
  M9ArchiveError,
  createM9PortableArchive,
  parseM9PortableArchive,
} from '../../src/persistence/m9Archive';
import {
  migrateM0ArchiveToM9,
  migrateM1ArchiveToM9,
  migrateM2SourceToM9,
  migrateM3PortableWorldToM9,
  migrateM4PortableWorldToM9,
  migrateM5PortableWorldToM9,
  migrateM6PortableWorldToM9,
  migrateM7PortableWorldToM9,
  migrateM8PortableWorldToM9,
} from '../../src/persistence/m9Migration';
import { validateM0Archive } from '../../src/persistence/legacyM0';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { executeCommand } from '../../src/simulation/core/engine';
import { hashCanonical } from '../../src/simulation/core/hash';
import { deriveStableId } from '../../src/simulation/core/ids';
import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../../src/simulation/core/m9Content';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_PORTABLE_OUTER_FORMAT_VERSION,
  M9_SCHEMA_VERSION,
} from '../../src/simulation/core/m9Types';
import { createWorld } from '../../src/simulation/core/state';
import { createM9ScenarioWorld } from '../../src/simulation/core/m9WorldCreation';
import { createM1Registry } from '../../src/simulation/core/registry';
import {
  buildM9ContentRegistry,
  resolveM9ModSet,
  resolveM9Scenario,
} from '../../src/modding/m9ModResolution';
import {
  M9ModError,
  M9_MOD_PNG_MAGIC,
  encodeM9ModPackage,
  parseM9ModPackage,
  validateM9ModPackage,
  type M9ModContent,
  type M9ModManifest,
} from '../../src/modding/m9Package';

const BASE_REGISTRY = createM9ContentRegistry();
const SHA256_HASH = /^sha256:[0-9a-f]{64}$/;
const PACKAGE_FIXTURE = 'm9-custom-scenario.package.json';
const PORTABLE_FIXTURE = 'm9-portable-archive.json';

interface OldChainPin {
  readonly inputSha256?: string;
  readonly rebindNote?: string;
  readonly seed?: string;
  readonly months?: number;
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
  readonly hashM8WorldState: string;
  readonly hashM9WorldState: string;
}

interface OldFixturePin {
  readonly seed: string;
  readonly monthsAdvanced: number;
  readonly exportedAtEpochMs: number;
  readonly sha256: string;
  readonly hashM5WorldState?: string;
  readonly hashM6WorldState?: string;
  readonly hashM7WorldState?: string;
  readonly hashM8WorldState?: string;
  readonly hashM9WorldState?: string;
  readonly checksum?: string;
  readonly eventCount?: number;
  readonly institutionCount?: number;
  readonly knowledgeChangeCount?: number;
  readonly ruinExplorationCount?: number;
  readonly transferredArtifactCount?: number;
  readonly activePactCount?: number;
  readonly awakenedCount?: number;
  readonly historicalSelectionCount?: number;
  readonly ruinCount?: number;
  readonly creatureCount?: number;
  readonly artifactCount?: number;
}

interface M9PortablePin {
  readonly seed: string;
  readonly monthsAdvanced: number;
  readonly exportedAtEpochMs: number;
  readonly sha256: string;
  readonly hashM9WorldState: string;
  readonly checksum: string;
  readonly eventCount: number;
  readonly v9MarkerCount: number;
  readonly ruleFiredCount: number;
  readonly compression: string;
  readonly formatVersion: number;
  readonly scenarioId: string;
  readonly modClosure: readonly string[];
}

interface M9PackagePin {
  readonly modId: string;
  readonly version: string;
  readonly mode: string;
  readonly sha256: string;
  readonly packageHash: string;
  readonly contentHash: string;
  readonly packageByteLength: number;
  readonly packIds: readonly string[];
  readonly definitionIds: readonly string[];
  readonly assetCount: number;
  readonly textCount: number;
  readonly sanitizedCount: number;
}

interface CompatExpected {
  readonly chains: {
    readonly 'm0-fixture': OldChainPin;
    readonly 'm1-fixture': OldChainPin;
    readonly 'm2-source': OldChainPin & { readonly seed: string; readonly months: number };
    readonly 'm3-portable': OldChainPin;
    readonly 'm4-portable': OldChainPin;
    readonly 'm7-portable': { readonly hashM8WorldState: string; readonly hashM9WorldState: string };
  };
  readonly fixtures: Record<string, OldFixturePin | M9PortablePin | M9PackagePin>;
}

/**
 * Every pre-M9 compat-expected value copied verbatim from the frozen file.
 * The M9 extension may only add `hashM9WorldState` keys (and the two new m9
 * fixture pins); every old value must stay byte-identical.
 */
const FROZEN_PRE_M9_CHAINS = {
  'm0-fixture': {
    inputSha256: '3b795c8e230e575c4402959f432e9ced2e14e1010ec1c40fae35384b02e67c2f',
    hashM5WorldState: 'sha256:6832b759227159f66109b0fabc24e02b60f9d6d6b80dcfa42e258a768099f6f0',
    migrationId: '6c885a73ba24a7f8026377b432e87b1bda5de3afa9cac5bb6d83e4e80379749d',
    eventCount: 10,
    hashM6WorldState: 'sha256:46d91a6a57472e763e78ff5943e5d65696412f4687879ed54081f68cf871415b',
    hashM7WorldState: 'sha256:24db872b53809fbfc89335e5a6d3f251872f194ab912f09e059d29d5db3ac9c8',
    hashM8WorldState: 'sha256:0aded176c08382c99b9d691a5956a7d5dba61a7497767af3acd091d175178de7',
  },
  'm1-fixture': {
    inputSha256: '301dafd77c662f96451948959a1b55191a61f10c5fbdcff65361e8044ddc1018',
    rebindNote: 'fixture state re-bound to the production M1 registry manifest (m1test pack is refused by frozen M2->M3)',
    hashM5WorldState: 'sha256:5d72245fe4adcf0dfcf46cb03567ba6f2a3d12d3da5c19421cc6596486adac38',
    migrationId: 'ac8be514c93871b5051fc399d4cca9be010b993478d9f73f5f3d15e90f7c0dbc',
    eventCount: 7,
    hashM6WorldState: 'sha256:5692f746f8288a1f3cec03ee8eda84aecc20ace04835bd09edd4637c82718a2c',
    hashM7WorldState: 'sha256:5841c0338ee898ff20cdde0cca44c434509ff9be89d93a607c76db135026aaee',
    hashM8WorldState: 'sha256:c3a73c0d2b7eb70c0bb9662a1bb27db30f28241fd63cd4b37c3b9e682dc61c93',
  },
  'm2-source': {
    seed: 'compat-m2-1',
    months: 3,
    hashM5WorldState: 'sha256:4331dffd889d423d51c1b48b6dd56a64cd185e70b756d9ff8609d05e44aa3633',
    migrationId: '81d17d2962faaa58d62b4444293db5bb934182e9c685a68899f62748db661c71',
    eventCount: 26,
    hashM6WorldState: 'sha256:832eec828aaca7020bedb405c5b38edb7d222bb472552b5adf121b230c278f2e',
    hashM7WorldState: 'sha256:c8ed462808b26a8144ae22a6bab647c4ab0e94f303f283aac8a3b70f050caf53',
    hashM8WorldState: 'sha256:2cf2f95d2e6bc52c3491e61169400bc9f440999d22f783d0f9434cf1463889b2',
  },
  'm3-portable': {
    hashM5WorldState: 'sha256:1c9cc8a210f6b1c78578ea5b3bd0054e20bca7ad403341f9b6744e8ea8fd387e',
    migrationId: '2de8516c47ca854b58dc57d70eefe4570e1acccf4e95d1a4113ba02c44ae18d3',
    eventCount: 58,
    hashM6WorldState: 'sha256:0cbd55220100fa3155c30726fdebb75a53e7b7aa6c0b8b1c70130188f54e0bef',
    hashM7WorldState: 'sha256:1e8f0feaf65f4256b523d3de55ff131ebb58e2878ba8c930f71b06bbeb96134f',
    hashM8WorldState: 'sha256:16907ea48c00bc30ff8461a63650bd328285c695611e0716ce46e2f6f7b813b7',
  },
  'm4-portable': {
    hashM5WorldState: 'sha256:e90352a83a6fab01d823b29ef1d12fc4ac2c82f5d308bbafeac0698c2e24df03',
    migrationId: '4e0fe54a9f04f2f4a2f72b2e276e0e2ca30214810e90cd01dfe8914f8639fd5b',
    eventCount: 59,
    hashM6WorldState: 'sha256:b242abf68a8626f0ea2232cbdaf465bea13114da13c14dd937a9f32bb36fc3e1',
    hashM7WorldState: 'sha256:cfb4b475490b203f8cedc29eb05f0ff651b98e01d368a831fb5b56bc8e353989',
    hashM8WorldState: 'sha256:d09816247dc5bce4cbe5fa8ced79400a54e5c1b0c09f9ee3bb1726c24c354a2d',
  },
} as const;

const FROZEN_PRE_M9_M7_PORTABLE_CHAIN = {
  hashM8WorldState: 'sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303',
} as const;

const FROZEN_PRE_M9_FIXTURES = {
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
    hashM8WorldState: 'sha256:ed97a812127f0a5b43102bbae34f044c05c15fb6c3bf92556c001f9dd659692c',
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
    hashM8WorldState: 'sha256:c9a1ab42ad70cffd853af72345b491861bf2c4f1e82a269731b4a55131d0147b',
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
    hashM8WorldState: 'sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303',
  },
  'm8-portable-archive.json': {
    seed: 'compat-m8-1',
    monthsAdvanced: 36,
    exportedAtEpochMs: 1700000000000,
    sha256: '712c1c712e05c76e547cfe65c1e8a1074b2aaefe53148bf28e6abac41cc81691',
    hashM8WorldState: 'sha256:598b99bf88cee006f3a39f12e60b93f2e2869c486edf6346f8daf2bb9865a7d1',
    checksum: 'sha256:598b99bf88cee006f3a39f12e60b93f2e2869c486edf6346f8daf2bb9865a7d1',
    eventCount: 6056,
    historicalSelectionCount: 1,
    ruinCount: 4,
    creatureCount: 4,
    artifactCount: 4,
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
const M9_REGISTRY = BASE_REGISTRY;

describe('M9 compatibility fixtures and canary (M9-AC-11, M9-T-21, M9-T-31, M9-P-02, M9-P-07, M9-P-16, M9-P-19)', () => {
  it('keeps every pre-M9 compat-expected key unchanged and adds hashM9WorldState keys', () => {
    for (const [name, frozen] of Object.entries(FROZEN_PRE_M9_CHAINS)) {
      const chain = EXPECTED.chains[name as keyof typeof FROZEN_PRE_M9_CHAINS];
      expect(chain, `chain ${name} old keys`).toMatchObject(frozen);
      expect(chain.hashM9WorldState, `chain ${name} M9 hash`).toMatch(SHA256_HASH);
    }
    expect(EXPECTED.chains['m7-portable']).toMatchObject(FROZEN_PRE_M9_M7_PORTABLE_CHAIN);
    expect(EXPECTED.chains['m7-portable'].hashM9WorldState).toMatch(SHA256_HASH);
    for (const [name, frozen] of Object.entries(FROZEN_PRE_M9_FIXTURES)) {
      const entry = EXPECTED.fixtures[name]!;
      expect(entry, `fixture ${name} old keys`).toMatchObject(frozen);
      if ('hashM8WorldState' in frozen) {
        expect((entry as OldFixturePin).hashM9WorldState, `fixture ${name} M9 hash`).toMatch(SHA256_HASH);
      }
    }
    const portablePin = EXPECTED.fixtures[PORTABLE_FIXTURE] as M9PortablePin;
    expect(portablePin.seed).toBe('m9-golden-standard-1');
    expect(portablePin.monthsAdvanced).toBeGreaterThanOrEqual(36);
    expect(portablePin.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(portablePin.hashM9WorldState).toMatch(SHA256_HASH);
    expect(portablePin.checksum).toMatch(SHA256_HASH);
    expect(portablePin.eventCount).toBeGreaterThan(0);
    expect(portablePin.v9MarkerCount).toBe(1);
    expect(portablePin.ruleFiredCount).toBe(0);
    expect(portablePin.compression).toBe('none');
    expect(portablePin.formatVersion).toBe(2);
    expect(portablePin.scenarioId).toBe(M9_STANDARD_SCENARIO_ID);
    expect(portablePin.modClosure).toEqual([]);

    const packagePin = EXPECTED.fixtures[PACKAGE_FIXTURE] as M9PackagePin;
    expect(packagePin.modId).toBe('m9-fixture-cultivation');
    expect(packagePin.version).toBe('1.0.0');
    expect(packagePin.mode).toBe('total-conversion');
    expect(packagePin.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(packagePin.packageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(packagePin.contentHash).toMatch(SHA256_HASH);
    expect(packagePin.packIds).toEqual(['m9-fixture-cultivation']);
    expect(packagePin.definitionIds).toEqual([
      'm9-fixture-cultivation:meter-spirit-energy',
      'm9-fixture-cultivation:rule-spiritual-breakthrough',
      'm9-fixture-cultivation:scenario-jade-cultivation',
      'm9-fixture-cultivation:trait-awakened-deferred',
      'm9-fixture-cultivation:trait-awakened-mark',
    ]);
    expect(packagePin.assetCount).toBe(1);
    expect(packagePin.textCount).toBeGreaterThanOrEqual(7);
    expect(packagePin.textCount).toBeLessThanOrEqual(8);
    expect(packagePin.sanitizedCount).toBe(0);
  });

  it('migrates every M0-M8 chain and fixture to its pinned hashM9WorldState', { timeout: 600_000 }, async () => {
    const chains = EXPECTED.chains;

    const m0Archive = validateM0Archive(JSON.parse(readFixture('m0-v1-save.json')) as unknown);
    expect(hashM9WorldState(migrateM0ArchiveToM9(m0Archive, { registry: M9_REGISTRY }).state))
      .toBe(chains['m0-fixture'].hashM9WorldState);

    const m1Archive = reBindM1Fixture(JSON.parse(readFixture('m1-v2-save.json')) as Parameters<typeof reBindM1Fixture>[0]);
    validateM1Archive(m1Archive);
    expect(hashM9WorldState(migrateM1ArchiveToM9(m1Archive, { registry: M9_REGISTRY }).state))
      .toBe(chains['m1-fixture'].hashM9WorldState);

    const m2Pin = chains['m2-source'];
    const m2Registry = createM1Registry();
    let m2State = createWorld({ seed: m2Pin.seed!, registry: m2Registry });
    for (let month = 1; month <= m2Pin.months!; month += 1) {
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
    expect(hashM9WorldState(migrateM2SourceToM9(normalizeM2Source(m2State, m2State.events), { registry: M9_REGISTRY }).state))
      .toBe(m2Pin.hashM9WorldState);

    expect(hashM9WorldState(migrateM3PortableWorldToM9(readFixture('m3-portable-archive.json'), { registry: M9_REGISTRY }).state))
      .toBe(chains['m3-portable'].hashM9WorldState);
    expect(hashM9WorldState(migrateM4PortableWorldToM9(readFixture('m4-portable-archive.json'), { registry: M9_REGISTRY }).state))
      .toBe(chains['m4-portable'].hashM9WorldState);
    expect(hashM9WorldState(migrateM5PortableWorldToM9(readFixture('m5-portable-archive.json'), { registry: M9_REGISTRY }).state))
      .toBe((EXPECTED.fixtures['m5-portable-archive.json'] as OldFixturePin).hashM9WorldState);
    expect(hashM9WorldState(migrateM6PortableWorldToM9(readFixture('m6-portable-archive.json'), { registry: M9_REGISTRY }).state))
      .toBe((EXPECTED.fixtures['m6-portable-archive.json'] as OldFixturePin).hashM9WorldState);

    const m7Migration = migrateM7PortableWorldToM9(readFixture('m7-portable-archive.json'), { registry: M9_REGISTRY });
    const m7Hash = hashM9WorldState(m7Migration.state);
    expect(m7Hash).toBe((EXPECTED.fixtures['m7-portable-archive.json'] as OldFixturePin).hashM9WorldState);
    expect(m7Hash).toBe(chains['m7-portable'].hashM9WorldState);
    expect(m7Migration.state.schemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(m7Migration.state.engineVersion).toBe(M9_ENGINE_VERSION);
    expect(m7Migration.state.origin).toBe(`migrated:${m7Migration.migrationId}`);
    expect(m7Migration.marker.payload.sourceEngineVersion).toBe('0.10.0');
    expect(m7Migration.marker.payload.sourceSchemaVersion).toBe(10);
    expect(m7Migration.marker.payload.targetEngineVersion).toBe(M9_ENGINE_VERSION);
    expect(m7Migration.marker.payload.targetSchemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(m7Migration.marker.payload.targetContentVersion).toBe(M9_CONTENT_PACK_VERSION);

    const m8Migration = await migrateM8PortableWorldToM9(readFixture('m8-portable-archive.json'), { registry: M9_REGISTRY });
    expect(hashM9WorldState(m8Migration.state))
      .toBe((EXPECTED.fixtures['m8-portable-archive.json'] as OldFixturePin).hashM9WorldState);
    expect(m8Migration.state.schemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(m8Migration.marker.payload.sourceEngineVersion).toBe('0.10.0');
    expect(m8Migration.marker.payload.sourceSchemaVersion).toBe(10);
  });

  it('reads the plain M9 v2 canary with a v9 marker and complete event chain; frozen M7/M8 readers reject it', () => {
    const pin = EXPECTED.fixtures[PORTABLE_FIXTURE] as M9PortablePin;
    const text = readFixture(PORTABLE_FIXTURE);
    expect(text.endsWith('\n')).toBe(false);
    expect(sha256(text)).toBe(pin.sha256);

    const archive = parseM9PortableArchive(text, { compression: 'none' });
    expect(archive.format).toBe(SAVE_FORMAT);
    expect(archive.formatVersion).toBe(M9_PORTABLE_OUTER_FORMAT_VERSION);
    expect(archive.formatVersion).toBe(2);
    expect(archive.compression).toBe('none');
    expect(archive.engineVersion).toBe(M9_ENGINE_VERSION);
    expect(archive.engineVersion).toBe('0.11.0');
    expect(archive.state.schemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(archive.state.engineVersion).toBe('0.11.0');
    expect(archive.state.seed).toBe(pin.seed);
    expect(archive.state.origin).toBe('new');
    expect(archive.state.clock.monthIndex).toBe(pin.monthsAdvanced);
    expect(archive.state.clock.monthIndex).toBeGreaterThanOrEqual(36);
    expect(archive.branch.branchId).toBe('main');
    expect(archive.branch.parentBranchId).toBeNull();
    expect(archive.branch.forkRevision).toBeNull();
    expect(archive.exportedAtEpochMs).toBe(pin.exportedAtEpochMs);
    expect(hashM9WorldState(archive.state)).toBe(pin.hashM9WorldState);
    expect(hashCanonical(archive.state)).toBe(pin.checksum);
    expect(archive.checksum).toBe(pin.checksum);
    expect(archive.contentManifestHash).toBe(archive.state.content.hash);
    expect(archive.state.content.packs.some((pack) => pack.id === 'shinobi-m9')).toBe(true);

    const events = archive.objectiveHistory.events;
    expect(events).toHaveLength(pin.eventCount);
    expect(archive.objectiveHistory.headSequence).toBe(pin.eventCount);
    const ids = events.map((event) => event.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(events.map((event) => event.sequence)).toEqual(
      Array.from({ length: pin.eventCount }, (_, index) => index + 1),
    );
    expect(archive.state.events).toEqual(events.slice(-archive.state.events.length));
    const v9Markers = events.filter((event) => event.type === 'world_upgraded'
      && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M9_EVENT_FORMAT_VERSION);
    expect(v9Markers).toHaveLength(pin.v9MarkerCount);
    expect(v9Markers).toHaveLength(1);
    const ruleFired = events.filter((event) => event.type === 'rule_fired');
    expect(ruleFired).toHaveLength(pin.ruleFiredCount);
    expect(ruleFired).toHaveLength(0);

    // The real writer reproduces the committed plaintext fixture byte-for-byte.
    const rebuilt = createM9PortableArchive({
      state: archive.state,
      objectiveHistory: archive.objectiveHistory,
      branch: archive.branch,
      exportedAtEpochMs: archive.exportedAtEpochMs,
      compression: 'none',
    });
    expect(JSON.stringify(rebuilt)).toBe(text);

    // Frozen M0-M8 readers must reject the M9 canary; the M9 reader rejects the M8 canary.
    const m8Text = readFixture('m8-portable-archive.json');
    const codeOfArchive = (run: () => unknown): string => {
      try {
        run();
      } catch (error) {
        return error instanceof ArchiveError ? error.code : `NON_ARCHIVE:${String(error)}`;
      }
      return 'NO_ERROR';
    };
    expect(codeOfArchive(() => parseM8PortableArchive(text, { compression: 'none' }))).not.toBe('NO_ERROR');
    expect(codeOfArchive(() => parseM7PortableArchive(text))).not.toBe('NO_ERROR');
    const codeOfM9 = (run: () => unknown): string => {
      try {
        run();
      } catch (error) {
        return error instanceof M9ArchiveError ? error.code : `NON_M9:${String(error)}`;
      }
      return 'NO_ERROR';
    };
    expect(codeOfM9(() => parseM9PortableArchive(m8Text, { compression: 'none' }))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOfM9(() => parseM9PortableArchive(text, { compression: 'gzip' }))).toBe('IMPORT_INVALID_FORMAT');
  });

  it('validates the M9 custom-scenario package fixture and installs it through the real registry path', () => {
    const pin = EXPECTED.fixtures[PACKAGE_FIXTURE] as M9PackagePin;
    const bytes = readFixtureBytes(PACKAGE_FIXTURE);
    const text = new TextDecoder().decode(bytes);
    expect(sha256(text)).toBe(pin.sha256);
    expect(bytes.byteLength).toBe(pin.packageByteLength);

    const validated = validateM9ModPackage(bytes, { resolvableDefinitions: BASE_REGISTRY.definitions() });
    expect(validated.packageHash).toBe(pin.packageHash);
    expect(validated.manifest.id).toBe(pin.modId);
    expect(validated.manifest.version).toBe(pin.version);
    expect(validated.manifest.mode).toBe(pin.mode);
    expect(validated.manifest.compatibleEngineRange).toBe('>=0.11.0 <0.12.0');
    expect(validated.manifest.dependencies).toEqual([]);
    expect(validated.manifest.conflicts).toEqual([]);
    expect(validated.manifest.overrides).toEqual([]);
    expect(validated.manifest.contentPackIds).toEqual(pin.packIds);
    expect(validated.sanitizedCount).toBe(pin.sanitizedCount);
    expect(validated.package.content.packs.map((pack) => pack.id)).toEqual(pin.packIds);
    expect(validated.package.content.packs[0]!.definitions.map((definition) => definition.id).sort())
      .toEqual(pin.definitionIds);
    expect(validated.package.assets).toHaveLength(pin.assetCount);
    expect(validated.package.assets[0]!.path).toBe('assets/jade.png');
    expect(Array.from(Buffer.from(validated.package.assets[0]!.bytesBase64, 'base64').subarray(0, 8)))
      .toEqual([...M9_MOD_PNG_MAGIC]);
    expect(validated.package.text).toHaveLength(pin.textCount);

    // encode(parse(bytes)) is byte-identical and keeps the same packageHash.
    const encoded = encodeM9ModPackage(validated.package as unknown as Parameters<typeof encodeM9ModPackage>[0]);
    expect(new TextDecoder().decode(encoded)).toBe(text);
    expect(parseM9ModPackage(encoded, { resolvableDefinitions: BASE_REGISTRY.definitions() }).manifest)
      .toEqual(validated.manifest);

    // Real install path: validated manifest/content -> resolveM9ModSet -> buildM9ContentRegistry -> scenario.
    const installed = [{
      manifest: validated.manifest as M9ModManifest,
      content: validated.package.content as M9ModContent,
    }];
    const resolvedSet = resolveM9ModSet(installed, [pin.modId]);
    expect(resolvedSet.closureIds).toEqual(pin.packIds);
    const built = buildM9ContentRegistry(BASE_REGISTRY, installed, resolvedSet.closureIds);
    expect(built.manifestHash).toBe(pin.contentHash);
    expect(built.manifest.packs.some((pack) => pack.id === pin.modId)).toBe(true);
    const scenario = resolveM9Scenario(
      installed,
      'm9-fixture-cultivation:scenario-jade-cultivation',
      BASE_REGISTRY,
    );
    expect(scenario.modIds).toEqual([pin.modId]);
    expect(scenario.scenario.baseRules).toBe('exclude');
    expect(scenario.scenario.iconPath).toBe('assets/jade.png');
    const world = createM9ScenarioWorld({
      seed: 'm9-custom-scenario-1',
      scenario,
      closureRegistry: built.registry,
    });
    expect(world.origin).toBe('scenario:m9-fixture-cultivation/scenario-jade-cultivation');
    expect(world.content.hash).toBe(pin.contentHash);
    expect(world.content.packs.some((pack) => pack.id === pin.modId)).toBe(true);
    expect(world.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });
  });

  it('rejects any single manifest.files sha256 tamper of the package fixture without re-encoding (property)', () => {
    const text = readFixture(PACKAGE_FIXTURE);
    const doc = JSON.parse(text) as {
      manifest: { files: Array<{ path: string; sha256: string }> };
    };
    expect(doc.manifest.files.length).toBeGreaterThan(0);
    const fileIndex = 0;
    const original = doc.manifest.files[fileIndex]!.sha256;
    const hexArb = fc.array(fc.integer({ min: 0, max: 15 }).map((nibble) => nibble.toString(16)), {
      minLength: 64,
      maxLength: 64,
    }).map((chars) => chars.join(''));
    const generated = hexArb.filter((hex) => hex !== original);
    fc.assert(fc.property(generated, (hex) => {
      const tampered = structuredClone(doc);
      tampered.manifest.files[fileIndex]!.sha256 = hex;
      const bytes = new TextEncoder().encode(JSON.stringify(tampered));
      let code: string | null = null;
      try {
        validateM9ModPackage(bytes, { resolvableDefinitions: BASE_REGISTRY.definitions() });
      } catch (error) {
        if (error instanceof M9ModError) code = error.code;
        else throw error;
      }
      expect(code).toBe('MOD_HASH_MISMATCH');
    }));
  });

  it('rejects any single-event portable archive tamper without recomputing checksums (property)', () => {
    const text = readFixture(PORTABLE_FIXTURE);
    const doc = JSON.parse(text) as {
      objectiveHistory: { events: Array<{ sequence: number; monthIndex: number }> };
    };
    const eventCount = doc.objectiveHistory.events.length;
    expect(eventCount).toBeGreaterThan(0);
    fc.assert(fc.property(
      fc.integer({ min: 0, max: eventCount - 1 }),
      fc.constantFrom('drop', 'bump-sequence', 'bump-month'),
      (index, mode) => {
        const tampered = structuredClone(doc);
        const event = tampered.objectiveHistory.events[index]!;
        if (mode === 'drop') tampered.objectiveHistory.events.splice(index, 1);
        else if (mode === 'bump-sequence') event.sequence += 1;
        else event.monthIndex += 1;
        const tamperedText = JSON.stringify(tampered);
        let code: string | null = null;
        try {
          parseM9PortableArchive(tamperedText, { compression: 'none' });
        } catch (error) {
          if (error instanceof M9ArchiveError) code = error.code;
          else throw error;
        }
        expect(code).not.toBeNull();
        expect(['IMPORT_INVALID_ARCHIVE', 'IMPORT_CHECKSUM_MISMATCH', 'IMPORT_INVALID_FORMAT']).toContain(code);
      },
    ));
  });

  it('rejects an inline-constructed invalid package with a closed MOD_* code', () => {
    const text = readFixture(PACKAGE_FIXTURE);
    const doc = JSON.parse(text) as { manifest: { id: string; files: Array<{ path: string; sha256: string }> } };
    doc.manifest.files[0]!.path = 'content/unknown.json';
    let code: string | null = null;
    try {
      validateM9ModPackage(new TextEncoder().encode(JSON.stringify(doc)), {
        resolvableDefinitions: BASE_REGISTRY.definitions(),
      });
    } catch (error) {
      if (error instanceof M9ModError) code = error.code;
      else throw error;
    }
    expect(code).toBe('MOD_FILES_MISMATCH');
  });
});
