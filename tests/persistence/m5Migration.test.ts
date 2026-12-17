import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { createM4World } from '../../src/persistence/m4Migration';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { advanceM4Month, type M4ArchiveBudgetContext } from '../../src/simulation/core/m4Engine';
import { createM3World } from '../../src/simulation/core/state';
import { createM3MapRegistry, createCoreRegistry, createM1Registry } from '../../src/simulation/core/registry';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import {
  M5_ENGINE_VERSION,
  M5_M3_CLAN_IDS,
  M5_SCHEMA_VERSION,
  M5_DEFAULT_SANDBOX_SETTINGS,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import { M5_OFFICE_PROVINCE_BY_ID, createM5WorldStateSchema } from '../../src/simulation/core/m5State';
import { m3WorldStateSchema, type M3WorldState } from '../../src/simulation/core/types';
import { ArchiveError } from '../../src/persistence/archive';
import {
  M5_DURABLE_HEADER_FORMAT_VERSION,
  M5_PORTABLE_HISTORY_FORMAT_VERSION,
  createM5PortableArchive,
  parseM5PortableArchive,
  serializeM5PortableArchive,
  validateM5ArchiveState,
  validateM5DurableHeaderV4,
  validateM5PortableHistoryV4,
} from '../../src/persistence/m5Archive';
import {
  migrateM0ArchiveToM5,
  migrateM1ArchiveToM5,
  migrateM2SourceToM5,
  migrateM3WorldToM5,
  migrateM4WorldToM5,
  type M5MigrationResult,
} from '../../src/persistence/m5Migration';
import { validateM0Archive } from '../../src/persistence/legacyM0';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { createWorld } from '../../src/simulation/core/state';
import { executeCommand } from '../../src/simulation/core/engine';

const REGISTRY = createM5ContentRegistry();
const SCHEMA = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

function assertValidMigration(migration: M5MigrationResult): void {
  const parsedState = SCHEMA.parse(migration.state);
  const header = validateM5DurableHeaderV4(migration.header);
  const history = validateM5PortableHistoryV4(migration.history, { header });
  const validated = validateM5ArchiveState(parsedState, history, OPTIONS, header);
  expect(validated.worldId).toBe(migration.state.worldId);
  expect(validated.schemaVersion).toBe(M5_SCHEMA_VERSION);
  expect(validated.engineVersion).toBe(M5_ENGINE_VERSION);
  expect(header.formatVersion).toBe(M5_DURABLE_HEADER_FORMAT_VERSION);
  expect(history.formatVersion).toBe(M5_PORTABLE_HISTORY_FORMAT_VERSION);
  expect(migration.history.checksum).toBe(migration.history.checksum.toLowerCase());
}

function budgetCounts(events: readonly unknown[], monthIndex: number): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) {
    if (typeof event !== 'object' || event === null) continue;
    const candidate = event as { readonly monthIndex?: unknown; readonly budgetClass?: unknown };
    if (candidate.monthIndex !== monthIndex || typeof candidate.budgetClass !== 'string') continue;
    counts[candidate.budgetClass] = (counts[candidate.budgetClass] ?? 0) + 1;
  }
  return counts;
}

function m4Source(seed = 'm5-m4-migration'): { readonly state: ReturnType<typeof createM4World>; readonly events: ReturnType<typeof createM4World>['events'] } {
  const registry = createM4Registry();
  const state = createM4World({ seed, registry });
  return { state, events: state.events };
}

function advanceM4SourceState(
  state: ReturnType<typeof createM4World>,
): ReturnType<typeof createM4World> {
  const nextMonthIndex = state.clock.monthIndex + 1;
  const outcome = advanceM4Month({
    state,
    archive: {
      worldId: state.worldId,
      headRevision: state.revision,
      contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
        headRevision: state.revision,
        terminalSettlement: null,
        deliveryReceipt: null,
      }])) as unknown as M4ArchiveBudgetContext['contractFactsById'],
      budget: {
        monthIndex: nextMonthIndex,
        targetMonthStatus: 'next',
        unclassifiedLegacyEvents: 0,
        emissions: [],
        activeContractIdsAtMonthEntry: state.contracts
          .map((contract) => contract.contractId)
          .sort(compareStableIds),
        ledgerEntryCount: 0,
        retainedLedgerSuffixCount: state.economy.ledger
          .filter((entry) => entry.monthIndex >= nextMonthIndex - 1).length,
      },
    },
    interruptionPolicy: 'none',
  });
  if (outcome.result.status !== 'applied') {
    throw new Error(`M4 source month did not apply: ${outcome.result.status}`);
  }
  return outcome.state;
}

function m3Source(seed = 'm5-m3-migration'): { readonly state: M3WorldState; readonly events: M3WorldState['events'] } {
  const registry = createM3MapRegistry();
  const state = createM3World({ seed, registry });
  return { state, events: state.events };
}

function assertMigratedShape(migration: M5MigrationResult): void {
  expect(migration.state.origin).toBe(`migrated:${migration.marker.payload.migrationId}`);
  expect(migration.state.politics.clans.map((clan) => clan.clanId).sort(compareStableIds))
    .toEqual([...M5_M3_CLAN_IDS].sort(compareStableIds));
  for (const character of migration.state.characters) {
    expect(character.bloodlineId).toBeNull();
    expect(character.professionId).toBeNull();
  }
  expect(migration.state.sandbox).toEqual(M5_DEFAULT_SANDBOX_SETTINGS);
  expect(migration.history.events.filter((event) => event.type === 'world_upgraded'
    && 'eventFormatVersion' in event && event.eventFormatVersion === 5)).toHaveLength(1);
  expect(migration.history.events.at(-1)?.type).toBe('world_upgraded');
  expect(migration.marker.sequence).toBe(migration.state.eventSequence);
  expect(migration.state.worldUpgradedSequence).toBe(migration.marker.sequence);
  expect(migration.header.worldUpgradedSequence).toBe(migration.marker.sequence);
  expect(migration.header.currentMonthBudgetCounts).toEqual({
    initialization: 0,
    migration: 0,
    inherited_pipeline: 0,
    economy_monthly: 0,
    contract_monthly: 0,
    politics_monthly: 0,
    public_command: 0,
    combat: 0,
    captivity: 0,
    health_monthly: 0,
    clan_leadership: 0,
    sandbox: 0,
    player_action: 0,
    ...budgetCounts(migration.history.events, migration.state.clock.monthIndex),
  });
}

describe('M5 world migration', () => {
  it('[M5-PER-05] migrates a schema-6 M4 world preserving source events/identity and mapping schema 7 state', () => {
    const { state: source, events } = m4Source('m5-m4-direct');
    const snapshotState = canonicalJson(source);
    const snapshotEvents = canonicalJson(events);

    const migration = migrateM4WorldToM5(source, events, { registry: REGISTRY });
    assertValidMigration(migration);
    assertMigratedShape(migration);

    expect(canonicalJson(source)).toBe(snapshotState);
    expect(canonicalJson(events)).toBe(snapshotEvents);
    expect(migration.state.schemaVersion).toBe(M5_SCHEMA_VERSION);
    expect(migration.state.engineVersion).toBe(M5_ENGINE_VERSION);
    expect(migration.state.worldId).not.toBe(source.worldId);
    expect(migration.state.content.hash).toBe(REGISTRY.manifest().hash);
    expect(migration.state.characters.map((character) => character.characterId))
      .toEqual(source.characters.map((character) => character.characterId));
    expect(migration.history.events.slice(0, events.length)).toEqual(events);
    expect(hashCanonical(migration.history.events.slice(0, events.length))).toBe(hashCanonical(events));
    expect(migration.marker.payload.sourceWorldId).toBe(source.worldId);
    expect(migration.marker.payload.sourceEngineVersion).toBe('0.6.0');
    expect(migration.marker.payload.sourceSchemaVersion).toBe(6);
    expect(migration.marker.payload.targetEngineVersion).toBe(M5_ENGINE_VERSION);
    expect(migration.marker.payload.targetSchemaVersion).toBe(M5_SCHEMA_VERSION);
    expect(migration.marker.payload.sourceHistoryDigest).toBe(migration.sourceHistoryDigest);
    expect(migration.marker.payload.migrationId).toBe(migration.migrationId);
    expect(migration.state.revision).toBe(source.revision);
    expect(migration.state.seed).toBe(source.seed);
    expect(migration.state.healthByCharacterId).toEqual(source.healthByCharacterId);
    expect(migration.state.contractFactsStartSequence).toBe(source.contractFactsStartSequence);
    expect(migration.state.archiveFloorSequence).toBe(source.archiveFloorSequence);
    expect(migration.state.legacyEventsUnavailable).toBe(source.legacyEventsUnavailable);
    expect(migration.state.worldId).toBe(deriveStableId('world', canonicalJson([
      M5_ENGINE_VERSION,
      M5_SCHEMA_VERSION,
      REGISTRY.manifest().hash,
      source.seed,
      migration.state.origin,
    ])));
    expect(migration.state.currentMonthEventCount).toBe(
      migration.history.events.filter((event) => event.monthIndex === source.clock.monthIndex).length,
    );
    expect(migration.state.currentMonthCommandExecutionIds).toEqual([]);
    const leaders = migration.state.politics.clans.map((clan) => clan.leaderCharacterId);
    expect(leaders.every((leader) => typeof leader === 'string')).toBe(true);

    const archive = createM5PortableArchive(migration.state, 1_700_000_000_000, migration.history.events, OPTIONS);
    const parsed = parseM5PortableArchive(serializeM5PortableArchive(archive), OPTIONS);
    expect(hashCanonical(parsed.state)).toBe(hashCanonical(migration.state));
  });

  it('[M5-PER-05] migrates a schema-5 M3 world directly with a 0.5.0/5 marker and initialized health', () => {
    const { state: source, events } = m3Source('m5-m3-direct');
    const snapshotState = canonicalJson(source);
    const snapshotEvents = canonicalJson(events);

    const migration = migrateM3WorldToM5(source, events, { registry: REGISTRY });
    assertValidMigration(migration);
    assertMigratedShape(migration);

    expect(canonicalJson(source)).toBe(snapshotState);
    expect(canonicalJson(events)).toBe(snapshotEvents);
    expect(migration.history.events.filter((event) => event.type === 'world_upgraded')).toHaveLength(1);
    expect(migration.history.events.slice(0, events.length)).toEqual(events);
    expect(hashCanonical(migration.history.events.slice(0, events.length))).toBe(hashCanonical(events));
    expect(migration.marker.payload.sourceWorldId).toBe(source.worldId);
    expect(migration.marker.payload.sourceEngineVersion).toBe('0.5.0');
    expect(migration.marker.payload.sourceSchemaVersion).toBe(5);
    expect(migration.state.characters.map((character) => character.characterId))
      .toEqual(source.characters.map((character) => character.characterId));
    for (const character of migration.state.characters) {
      expect(migration.state.healthByCharacterId[character.characterId]).toEqual({
        characterId: character.characterId,
        vitality: character.status === 'living' ? 1_000 : 0,
        energy: character.status === 'living' ? 1_000 : 0,
        injuries: [],
        captivity: null,
        lastEscapeAttemptMonthIndex: null,
        lastCaptivityExitMonthIndex: null,
      });
    }
    const expectedLeaders = source.politics.clans.map((clan) => {
      const memberIds = source.politics.clanMemberships
        .filter((membership) => membership.clanId === clan.clanId && membership.status === 'active')
        .map((membership) => membership.characterId)
        .filter((characterId) => source.characters.some((character) =>
          character.characterId === characterId && character.status === 'living'))
        .sort(compareStableIds);
      return { clanId: clan.clanId, leaderCharacterId: memberIds[0] ?? null };
    });
    expect(migration.state.politics.clans).toEqual(expectedLeaders);
    expect(migration.state.politics.clanMemberships).toEqual(source.politics.clanMemberships);
    expect(migration.state.economy).toEqual(source.economy);
    expect(migration.state.contracts).toEqual([]);
    expect(migration.state.currentMonthCommandExecutionIds).toEqual([]);
    expect(migration.state.currentMonthEventCount).toBe(events.length + 1);
  });

  it('[M5-PER-05] migrates the M2->M3->M4->M5 chain preserving mixed-format source bytes', () => {
    const m3Registry = createM3MapRegistry();
    const m2Registry = createM1Registry();
    const created = createWorld({ seed: 'm5-m2-chain', registry: m2Registry });
    const advanced = executeCommand(created, {
      commandId: 'm5-m2-chain-advance',
      actorId: created.controllerId,
      expectedRevision: created.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    expect(advanced.result.status).toBe('applied');
    const m2 = advanced.state;
    const snapshot = normalizeM2Source(m2, m2.events);

    const migration = migrateM2SourceToM5(snapshot, { registry: REGISTRY });
    assertValidMigration(migration);
    assertMigratedShape(migration);
    expect(migration.state.content.hash).toBe(REGISTRY.manifest().hash);

    expect(migration.history.events.slice(0, m2.events.length)).toEqual(m2.events);
    expect(hashCanonical(migration.history.events.slice(0, m2.events.length))).toBe(hashCanonical(m2.events));
    expect(migration.marker.payload.sourceEngineVersion).toBe('0.6.0');
    expect(migration.marker.payload.sourceSchemaVersion).toBe(6);
    const markers = migration.history.events.filter((event) => event.type === 'world_upgraded');
    expect(markers).toHaveLength(2);
    expect(markers[0]).toMatchObject({ eventFormatVersion: 4 });
    expect(markers[1]).toMatchObject({ eventFormatVersion: 5 });
    const formats = new Set(migration.history.events.map((event) =>
      'eventFormatVersion' in event ? event.eventFormatVersion : 0));
    expect(formats.has(1)).toBe(true);
    expect(formats.has(3)).toBe(true);
    expect(formats.has(4)).toBe(true);
    expect(formats.has(5)).toBe(true);
    const currentMonth = migration.history.events.filter((event) => event.monthIndex === m2.clock.monthIndex);
    expect(migration.state.currentMonthEventCount).toBe(currentMonth.length);
    expect(migration.state.currentMonthBirthCount).toBe(currentMonth.filter((event) => event.type === 'character_born').length);
    expect(migration.header.currentMonthBudgetCounts).toEqual({
      initialization: 0,
      migration: 0,
      inherited_pipeline: 0,
      economy_monthly: 0,
      contract_monthly: 0,
      politics_monthly: 0,
      public_command: 0,
      combat: 0,
      captivity: 0,
      health_monthly: 0,
      clan_leadership: 0,
      sandbox: 0,
      player_action: 0,
      ...budgetCounts(currentMonth, m2.clock.monthIndex),
    });
    expect(m3Registry.manifest().packs.every((pack) => REGISTRY.manifest().packs.some((target) =>
      target.id === pack.id && target.version === pack.version && target.hash === pack.hash))).toBe(true);

    const archive = createM5PortableArchive(migration.state, 1_700_000_000_000, migration.history.events, OPTIONS);
    expect(parseM5PortableArchive(serializeM5PortableArchive(archive), OPTIONS).state.worldId)
      .toBe(migration.state.worldId);
  });

  it('[M5-PER-05] migrates the M1 fixture chain through M2->M3->M4->M5 preserving format-1 history', () => {
    const raw = JSON.parse(readFileSync(new URL('../fixtures/m1-v2-save.json', import.meta.url), 'utf8')) as {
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
        events: unknown[];
        [key: string]: unknown;
      };
      [key: string]: unknown;
    };
    // The frozen M1 fixture carries the m1test pack, which the frozen
    // M2->M3 migration correctly refuses. Re-bind the same state/events to
    // the production M1 registry manifest to exercise the production chain.
    const content = createM1Registry().manifest();
    const state = structuredClone(raw.state);
    state.content = content;
    state.worldId = deriveStableId('world', `${state.engineVersion}|${state.schemaVersion}|${content.hash}|${state.seed}`);
    state.controllerId = deriveStableId('player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`);
    const archive = {
      ...raw,
      contentManifestHash: content.hash,
      state,
    };
    archive.checksum = hashCanonical(state);
    const validated = validateM1Archive(archive);
    const sourceEvents = validated.state.events;
    const migration = migrateM1ArchiveToM5(archive, { registry: REGISTRY });
    assertValidMigration(migration);
    assertMigratedShape(migration);
    expect(migration.state.content.hash).toBe(REGISTRY.manifest().hash);

    expect(migration.history.events.slice(0, sourceEvents.length)).toEqual(sourceEvents);
    expect(hashCanonical(migration.history.events.slice(0, sourceEvents.length))).toBe(hashCanonical(sourceEvents));
    const formats = new Set(migration.history.events.map((event) =>
      'eventFormatVersion' in event ? event.eventFormatVersion : 0));
    expect(formats.has(1)).toBe(true);
    expect(formats.has(3)).toBe(true);
    expect(formats.has(4)).toBe(true);
    expect(formats.has(5)).toBe(true);
    expect(migration.marker.payload.sourceEngineVersion).toBe('0.6.0');
    expect(migration.marker.payload.sourceSchemaVersion).toBe(6);
    expect(migration.state.politics.clans).toHaveLength(2);
  });

  it('[M5-PER-05] migrates the M0 fixture chain through M2->M3->M4->M5', () => {
    const raw = JSON.parse(readFileSync(new URL('../fixtures/m0-v1-save.json', import.meta.url), 'utf8')) as unknown;
    const archive = validateM0Archive(raw);
    const migration = migrateM0ArchiveToM5(raw, { registry: REGISTRY });
    assertValidMigration(migration);
    assertMigratedShape(migration);

    const sourceEvents = archive.state.events;
    expect(migration.history.events.slice(0, sourceEvents.length)).toEqual(sourceEvents);
    expect(hashCanonical(migration.history.events.slice(0, sourceEvents.length))).toBe(hashCanonical(sourceEvents));
    expect(migration.marker.payload.sourceEngineVersion).toBe('0.6.0');
    expect(migration.marker.payload.sourceSchemaVersion).toBe(6);
    expect(migration.state.politics.clans).toHaveLength(2);
  });

  it('[M5-PER-05] is idempotent for an identical source and changes identity when the source snapshot changes', () => {
    const { state, events } = m3Source('m5-m3-idempotent');
    const first = migrateM3WorldToM5(state, events, { registry: REGISTRY });
    const second = migrateM3WorldToM5(state, events, { registry: REGISTRY });
    expect(canonicalJson(first.state)).toBe(canonicalJson(second.state));
    expect(first.migrationId).toBe(second.migrationId);
    expect(first.history.checksum).toBe(second.history.checksum);
    expect(first.header.checksum).toBe(second.header.checksum);
    expect(first.state.worldId).toBe(second.state.worldId);

    const other = m3Source('m5-m3-changed');
    const changed = migrateM3WorldToM5(other.state, other.events, { registry: REGISTRY });
    expect(changed.migrationId).not.toBe(first.migrationId);
    expect(changed.state.worldId).not.toBe(first.state.worldId);

    const m4 = m4Source('m5-m4-idempotent');
    const m4First = migrateM4WorldToM5(m4.state, m4.events, { registry: REGISTRY });
    const m4Second = migrateM4WorldToM5(m4.state, m4.events, { registry: REGISTRY });
    expect(hashCanonical(m4First.state)).toBe(hashCanonical(m4Second.state));
    expect(m4First.marker.id).toBe(m4Second.marker.id);
  });

  it('[M5-PER-05] changes migration identity when the same source world head advances', () => {
    const registry = createM4Registry();
    const source = createM4World({ seed: 'm5-m4-changed-source', registry });
    const first = migrateM4WorldToM5(source, source.events, { registry: REGISTRY });
    assertValidMigration(first);

    const advanced = advanceM4SourceState(source);
    expect(advanced.worldId).toBe(source.worldId);
    expect(advanced.eventSequence).toBeGreaterThan(source.eventSequence);
    const second = migrateM4WorldToM5(advanced, advanced.events, { registry: REGISTRY });
    assertValidMigration(second);

    expect(second.sourceWorldId).toBe(first.sourceWorldId);
    expect(second.migrationId).not.toBe(first.migrationId);
    expect(second.state.worldId).not.toBe(first.state.worldId);
    expect(second.marker.payload.sourceEngineVersion).toBe('0.6.0');
  });

  it('[M5-PER-05] rejects invalid sources, malformed histories and incompatible content atomically', () => {
    const { state: m4State, events: m4Events } = m4Source('m5-migration-reject-m4');
    const { state: m3State, events: m3Events } = m3Source('m5-migration-reject-m3');
    const m4StateBefore = canonicalJson(m4State);
    const m4EventsBefore = canonicalJson(m4Events);
    const m3StateBefore = canonicalJson(m3State);
    const m3EventsBefore = canonicalJson(m3Events);

    const expectRejected = (fn: () => unknown) => {
      expect(fn).toThrow();
      expect(canonicalJson(m4State)).toBe(m4StateBefore);
      expect(canonicalJson(m4Events)).toBe(m4EventsBefore);
      expect(canonicalJson(m3State)).toBe(m3StateBefore);
      expect(canonicalJson(m3Events)).toBe(m3EventsBefore);
    };

    expectRejected(() => migrateM4WorldToM5({ ...m4State, tickCount: m4State.tickCount + 5 }, m4Events, { registry: REGISTRY }));
    expectRejected(() => migrateM4WorldToM5(m4State, m4Events.slice(0, -1), { registry: REGISTRY }));
    expectRejected(() => migrateM4WorldToM5({ ...m4State, schemaVersion: 5 as unknown as 6 }, m4Events, { registry: REGISTRY }));
    expectRejected(() => migrateM4WorldToM5(m4State, m4Events, { registry: createCoreRegistry() }));

    expectRejected(() => migrateM3WorldToM5({ ...m3State, tickCount: m3State.tickCount + 1 }, m3Events, { registry: REGISTRY }));
    expectRejected(() => migrateM3WorldToM5({ ...m3State, schemaVersion: 4 as unknown as 5 }, m3Events, { registry: REGISTRY }));
    expectRejected(() => migrateM3WorldToM5(m3State, m3Events.slice(0, -1), { registry: REGISTRY }));
    expectRejected(() => migrateM3WorldToM5(m3State, [
      ...m3Events.slice(0, 2),
      ...m3Events.slice(3),
    ] as M3WorldState['events'], { registry: REGISTRY }));
    expectRejected(() => migrateM3WorldToM5(m3State, m3Events.map((event, index) =>
      index === 1 ? { ...event, id: 'evt_zzzzzz' } : event) as M3WorldState['events'], { registry: REGISTRY }));
    expectRejected(() => migrateM3WorldToM5(m3State, m3Events, { registry: createM4Registry() }));

    expectRejected(() => migrateM3WorldToM5(
      m3WorldStateSchema.parse({ ...m3State, currentMonthEventCount: m3State.currentMonthEventCount + 1 }),
      m3Events,
      { registry: REGISTRY },
    ));
  });

  it('[M5-PER-03] migrated archives reject illegal projections and tampered imports', () => {
    const { state, events } = m3Source('m5-migrated-corrupt');
    const migration = migrateM3WorldToM5(state, events, { registry: REGISTRY });
    const text = serializeM5PortableArchive(createM5PortableArchive(
      migration.state,
      1_700_000_000_000,
      migration.history.events,
      OPTIONS,
    ));
    const parsed = JSON.parse(text) as { state: M5WorldState; checksum: string };
    parsed.checksum = `sha256:${'0'.repeat(64)}`;
    expect(() => parseM5PortableArchive(JSON.stringify(parsed), OPTIONS))
      .toThrowError(ArchiveError);
    expect(() => parseM5PortableArchive(text.slice(0, 20), OPTIONS)).toThrow();
  });
});
