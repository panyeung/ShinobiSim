import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  SAVE_FORMAT,
  SAVE_FORMAT_VERSION,
  parseM3PortableArchive,
  parsePortableArchive,
} from '../../src/persistence/archive';
import { validateM0Archive } from '../../src/persistence/legacyM0';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import {
  parseM4PortableArchive,
  validateM4DurableHeaderV3,
  validateM4PortableHistoryV3,
} from '../../src/persistence/m4Archive';
import {
  validateM5DurableHeaderV4,
  validateM5PortableHistoryV4,
  createM5PortableArchive,
  parseM5PortableArchive,
  serializeM5PortableArchive,
} from '../../src/persistence/m5Archive';
import {
  migrateM0ArchiveToM5,
  migrateM1ArchiveToM5,
  migrateM2SourceToM5,
  migrateM3WorldToM5,
  migrateM4WorldToM5,
} from '../../src/persistence/m5Migration';
import {
  migrateM0ArchiveToM6,
  migrateM1ArchiveToM6,
  migrateM2SourceToM6,
  migrateM3WorldToM6,
  migrateM4WorldToM6,
  migrateM5WorldToM6,
  type M6MigrationResult,
} from '../../src/persistence/m6Migration';
import type { M5MigrationResult } from '../../src/persistence/m5Migration';
import {
  M6_DURABLE_HEADER_FORMAT_VERSION,
  M6_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
  computeM6SourceHistoryDigest,
  createM6PortableArchive,
  m6DurableHeaderChecksum,
  m6PortableHistoryChecksum,
  parseM6PortableArchive,
  serializeM6PortableArchive,
  validateM6ArchiveState,
  validateM6DurableHeaderV5,
  validateM6PortableHistoryV5,
  type M6DurableHeaderV5,
  type M6PortableHistoryV5,
  type M6PortableArchive,
  type M6WorldUpgradedEvent,
} from '../../src/persistence/m6Archive';
import {
  M6_INDEXEDDB_DATABASE_NAME,
  M6_INDEXEDDB_DATABASE_VERSION,
  M6_INDEXEDDB_OBJECT_STORE,
  M6MigrationConflictError,
  M6SaveConflictError,
  openM6SaveStore,
} from '../../src/persistence/m6Store';
import { openM5SaveStore } from '../../src/persistence/m5Store';
import { normalizeM2Source, parseM2PortableSource, validateM2StoredSource } from '../../src/persistence/m3Source';
import { createWorldLock } from '../../src/persistence/worldLock';
import { createInitialCivics } from '../../src/simulation/civics/nations';
import { executeCommand } from '../../src/simulation/core/engine';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { HASH_VERSION, canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { createM4World } from '../../src/persistence/m4Migration';
import { createM4Registry, m4Content } from '../../src/simulation/core/m4Content';
import { createM3MapRegistry, createM1Registry } from '../../src/simulation/core/registry';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { advanceM5Month } from '../../src/simulation/core/m5Engine';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { M5_CLAN_IDS, type M5WorldState } from '../../src/simulation/core/m5Types';
import { createM6ContentRegistry, m6Content } from '../../src/simulation/core/m6Content';
import {
  advanceM6Month,
  executeM6Command,
  type M6ArchiveBudgetContext,
} from '../../src/simulation/core/m6Engine';
import { createM6WorldStateSchema, hashM6WorldState } from '../../src/simulation/core/m6State';
import {
  M6_CONTENT_PACK_VERSION,
  M6_DURABLE_FORMAT_VERSION,
  M6_ENGINE_VERSION,
  M6_EVENT_FORMAT_VERSION,
  M6_INITIAL_TOTAL_POPULATION,
  M6_MAX_EVENTS,
  M6_MAX_MIGRATION_EVENTS,
  M6_PORTABLE_HISTORY_FORMAT_VERSION,
  M6_PORTABLE_OUTER_FORMAT_VERSION,
  M6_SCHEMA_VERSION,
  M6_TOTAL_CURRENCY,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { createWorld } from '../../src/simulation/core/state';
import {
  m3ArchiveEventSchema,
  m3WorldStateSchema,
  worldEventSchema,
  worldStateSchema,
} from '../../src/simulation/core/types';
import { m4ArchiveEventSchema } from '../../src/simulation/core/m4Types';
import { createM4WorldStateSchema } from '../../src/simulation/core/m4State';
import { m5ArchiveEventSchema } from '../../src/simulation/core/m5Types';
import { createM5WorldStateSchema } from '../../src/simulation/core/m5State';
import { M5RunArchiveTracker } from '../../tools/m5-harness';
import { failObjectStoreWrites } from './m1TestStoreHelpers';

const REGISTRY = createM6ContentRegistry();
const M5_REGISTRY = createM5ContentRegistry();
const M4_REGISTRY = createM4Registry();
const OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M5_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const CONTENT = m6Content(REGISTRY);
const RULES = CONTENT.rules();
const S1 = 'shinobi-m3:settlement-s1';
const BLUEPRINT_GRANARY = 'shinobi-m6:blueprint-granary';

function fixtureText(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

function assertM6Valid(state: M6WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function contractFactsFor(state: M6WorldState): NonNullable<M6ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>;
}

function eventBudgetFields(event: M6ArchiveEvent) {
  const candidate = event as {
    readonly budgetClass?: M6BudgetClass;
    readonly commandExecutionId?: string | null;
  };
  if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined) return null;
  return { budgetClass: candidate.budgetClass, commandExecutionId: candidate.commandExecutionId };
}

function currentArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m6-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M6ArchiveEvent[]>();
  for (const event of current) {
    const fields = eventBudgetFields(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const list = groups.get(fields.commandExecutionId) ?? [];
    list.push(event);
    groups.set(fields.commandExecutionId, list);
  }
  const emissions: M6ArchiveBudgetContext['budget']['emissions'][number][] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of current) {
    const fields = eventBudgetFields(event);
    if (!fields) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = fields;
    let source: M6ArchiveBudgetContext['budget']['emissions'][number]['source'];
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization' ? 'initialization'
        : budgetClass === 'migration' ? 'migration' : 'ordinary_command';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((entry) => entry.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
    emissions.push({
      budgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' && typeof payload.contractId === 'string'
        ? payload.contractId : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? String(payload.settlementId ?? '') : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function nextArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function advanceM6(state: M6WorldState): M6WorldState {
  const outcome = advanceM6Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code} ${outcome.result.message}` : outcome.result.status;
    throw new Error(`M6 month ${outcome.result.monthIndex} did not apply: ${detail}`);
  }
  assertM6Valid(outcome.state);
  return outcome.state;
}

function sendM6(state: M6WorldState, kind: string, payload: Record<string, unknown>, commandId: string): M6WorldState {
  const outcome = executeM6Command(state, {
    commandId,
    actorId: state.politics.controlledCharacterId,
    expectedRevision: state.revision,
    kind,
    payload,
  }, currentArchive(state));
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code} ${outcome.result.message}` : outcome.result.status;
    throw new Error(`M6 command ${kind} did not apply: ${detail}`);
  }
  assertM6Valid(outcome.state);
  return outcome.state;
}

function advanceM5Once(state: M5WorldState): { readonly state: M5WorldState; readonly events: M5WorldState['events'] } {
  const tracker = new M5RunArchiveTracker(state);
  const outcome = advanceM5Month({ state, archive: tracker.nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status !== 'applied') throw new Error(`M5 month did not apply: ${outcome.result.status}`);
  tracker.onAdvanceMonth(outcome.result.events);
  expect(tracker.events.length).toBe(outcome.state.eventSequence);
  return { state: outcome.state, events: tracker.events };
}

function buildRichWorld(seed: string): M6WorldState {
  let state = createM6World({ seed, registry: REGISTRY });
  const actorId = state.politics.controlledCharacterId;
  state = sendM6(state, 'found_institution', {
    actingCharacterId: actorId,
    settlementId: S1,
    blueprintId: BLUEPRINT_GRANARY,
  }, `${seed}-institution`);
  state = sendM6(state, 'set_sandbox_settings', {
    actingCharacterId: actorId,
    lifespanScaleBp: 2_500,
  }, `${seed}-sandbox`);
  state = advanceM6(state);
  expect(state.eventSequence).toBe(state.events.length);
  return state;
}

function initialCivicsOf(state: M6WorldState) {
  return createInitialCivics(
    {
      clock: { monthIndex: state.clock.monthIndex },
      characters: state.characters.map((character) => ({
        characterId: character.characterId,
        status: character.status,
      })),
      politics: {
        clans: state.politics.clans.map((clan) => ({
          clanId: clan.clanId,
          leaderCharacterId: clan.leaderCharacterId,
        })),
        clanMemberships: state.politics.clanMemberships.map((membership) => ({
          clanId: membership.clanId,
          characterId: membership.characterId,
          status: membership.status,
        })),
      },
    },
    {
      rules: () => ({
        legitimacy: RULES.legitimacy,
        secession: RULES.secession,
        initialNations: RULES.initialNations,
      }),
    },
  );
}

function frozenM4OfficeProvinces(): Readonly<Record<string, string>> {
  const content = m4Content(M4_REGISTRY);
  return Object.fromEntries(M4_REGISTRY.m3Map().offices.map((office) => {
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

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof ArchiveError) return error.code;
    throw error;
  }
  throw new Error('Expected ArchiveError');
}

function assertMigrationInvariants(
  migration: M6MigrationResult,
  sourceWorldId: string,
  sourceEvents?: readonly unknown[],
): void {
  const parsedState = SCHEMA.parse(migration.state);
  const header = validateM6DurableHeaderV5(migration.header);
  const history = validateM6PortableHistoryV5(migration.history, { header });
  const validated = validateM6ArchiveState(parsedState, history, OPTIONS, header);
  expect(validated.worldId).toBe(migration.state.worldId);
  expect(header.formatVersion).toBe(M6_DURABLE_HEADER_FORMAT_VERSION);
  expect(header.formatVersion).toBe(M6_DURABLE_FORMAT_VERSION);
  expect(history.formatVersion).toBe(M6_PORTABLE_HISTORY_INNER_FORMAT_VERSION);
  expect(history.formatVersion).toBe(M6_PORTABLE_HISTORY_FORMAT_VERSION);
  expect(migration.sourceWorldId).toBe(sourceWorldId);
  expect(migration.state.schemaVersion).toBe(M6_SCHEMA_VERSION);
  expect(migration.state.engineVersion).toBe(M6_ENGINE_VERSION);
  expect(migration.state.worldId).not.toBe(sourceWorldId);
  expect(migration.state.origin).toBe(`migrated:${migration.migrationId}`);
  expect(header.origin).toBe(migration.state.origin);

  const markers = history.events.filter((event) =>
    event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M6_EVENT_FORMAT_VERSION);
  expect(markers).toHaveLength(1);
  const marker = markers[0] as unknown as M6WorldUpgradedEvent;
  expect(marker.sequence).toBe(migration.state.worldUpgradedSequence);
  expect(marker.id).toBe(migration.marker.id);
  expect(marker.payload.sourceEngineVersion).toBe('0.7.0');
  expect(marker.payload.sourceSchemaVersion).toBe(7);
  expect(marker.payload.sourceWorldId).toBe(sourceWorldId);
  expect(marker.payload.targetEngineVersion).toBe(M6_ENGINE_VERSION);
  expect(marker.payload.targetSchemaVersion).toBe(M6_SCHEMA_VERSION);
  expect(marker.payload.targetOrigin).toBe(migration.state.origin);
  expect(marker.payload.sourceHistoryDigest).toBe(migration.sourceHistoryDigest);
  expect(marker.payload.migrationId).toBe(migration.migrationId);
  expect(migration.marker.payload).toEqual(marker.payload);

  for (const event of history.events) {
    const format = (event as { readonly eventFormatVersion?: number }).eventFormatVersion;
    if (event.sequence < marker.sequence) expect(format).not.toBe(M6_EVENT_FORMAT_VERSION);
    else expect(format).toBe(M6_EVENT_FORMAT_VERSION);
  }
  const migrationClassEvents = history.events.filter((event) =>
    (event as { readonly budgetClass?: M6BudgetClass }).budgetClass === 'migration');
  expect(migrationClassEvents.length).toBeLessThanOrEqual(M6_MAX_MIGRATION_EVENTS);
  expect(M6_MAX_MIGRATION_EVENTS).toBe(42);
  expect(migration.state.eventSequence).toBe(history.headSequence);
  expect(migration.state.events.length).toBeLessThanOrEqual(M6_MAX_EVENTS);
  if (sourceEvents !== undefined) {
    expect(history.events.slice(0, sourceEvents.length)).toEqual(sourceEvents);
    expect(hashCanonical(history.events.slice(0, sourceEvents.length))).toBe(hashCanonical(sourceEvents));
    expect(computeM6SourceHistoryDigest(
      history.sourceArchiveFloorSequence,
      history.sourceLegacyEventsUnavailable,
      history.events.slice(0, sourceEvents.length),
    )).toBe(migration.sourceHistoryDigest);
  }
  expect(migration.state.civics).toEqual(initialCivicsOf(migration.state));

  const archive = createM6PortableArchive(migration.state, 1_700_000_000_000, migration.history.events, OPTIONS);
  const parsed = parseM6PortableArchive(serializeM6PortableArchive(archive), OPTIONS);
  expect(hashM6WorldState(parsed.state)).toBe(hashM6WorldState(migration.state));
}

interface FixtureData {
  readonly fresh: M6WorldState;
  readonly rich: M6WorldState;
  readonly richArchive: M6PortableArchive;
  readonly richText: string;
  readonly m4Contents: ReturnType<typeof parseM4PortableArchive>;
  readonly m5Source: M5MigrationResult;
  readonly m5SourceAdvanced: { readonly state: M5WorldState; readonly events: M5WorldState['events'] };
  readonly m5Fixture: ReturnType<typeof parseM5PortableArchive>;
  readonly m5FixtureText: string;
}

let data: FixtureData;

beforeAll(() => {
  const fresh = createM6World({ seed: 'm6-archive-fresh', registry: REGISTRY });
  const rich = buildRichWorld('m6-archive-rich');
  const richArchive = createM6PortableArchive(rich, 1_700_000_000_000, rich.events, OPTIONS);
  const richText = serializeM6PortableArchive(richArchive);
  const m4Contents = parseM4PortableArchive(fixtureText('m4-portable-archive.json'), {
    officeProvinceById: frozenM4OfficeProvinces(),
  });
  const m5Source = migrateM4WorldToM5ForFixture(m4Contents);
  const m5SourceAdvanced = advanceM5Once(m5Source.state);
  const m5FixtureText = fixtureText('m5-portable-archive.json');
  const m5Fixture = parseM5PortableArchive(m5FixtureText, M5_OPTIONS);
  data = { fresh, rich, richArchive, richText, m4Contents, m5Source, m5SourceAdvanced, m5Fixture, m5FixtureText };
});

function migrateM4WorldToM5ForFixture(contents: ReturnType<typeof parseM4PortableArchive>) {
  return migrateM4WorldToM5(contents.state, contents.objectiveEvents, { registry: M5_REGISTRY });
}

describe('M6 archive round-trip and 8 MiB boundary (M6-P-01, M6-P-04, M6-P-06, M6-P-10, M6-P-11)', () => {
  it('[M6-P-01] keeps month, revision, events, all civics fields, sandbox and canonical hash across export/import', () => {
    const { rich, richText } = data;
    expect(rich.civics.institutions.length).toBeGreaterThanOrEqual(1);
    expect(rich.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 2_500 });
    const parsed = parseM6PortableArchive(richText, OPTIONS);
    expect(parsed.state).toEqual(rich);
    expect(hashM6WorldState(parsed.state)).toBe(hashM6WorldState(rich));
    expect(hashCanonical(parsed.state)).toBe(hashCanonical(rich));
    expect(parsed.state.clock.monthIndex).toBe(rich.clock.monthIndex);
    expect(parsed.state.revision).toBe(rich.revision);
    expect(parsed.state.civics).toEqual(rich.civics);
    expect(parsed.state.sandbox).toEqual(rich.sandbox);
    expect(parsed.state.civics.nations.length).toBeGreaterThanOrEqual(2);
    expect(parsed.state.civics.knowledge).toHaveLength(12);
    expect(parsed.state.civics.institutions.some((entry) => entry.blueprintId === BLUEPRINT_GRANARY)).toBe(true);
    expect(parsed.state.civics).toMatchObject({
      villages: [], research: [], wars: [], truces: [], casualtiesTotal: 0,
    });
    expect(parsed.state.civics.nextNationSerial).toBeGreaterThan(2);
    expect(parsed.state.civics.nextInstitutionSerial).toBeGreaterThan(1);
    expect(parsed.objectiveEvents).toEqual(rich.events);
    const sequences = parsed.objectiveEvents.map((event) => event.sequence);
    expect(sequences).toEqual(rich.events.map((event) => event.sequence));
    expect(new Set(sequences).size).toBe(sequences.length);
    expect(parsed.objectiveEvents.map((event) => event.id)).toEqual(rich.events.map((event) => event.id));
    expect(parsed.history.checksum).toBe(validateM6PortableHistoryV5(parsed.history).checksum);
    expect(parsed.objectiveEvents).toHaveLength(rich.eventSequence - rich.archiveFloorSequence + 1);
  });

  it('[M6-P-04/M6-P-11] accepts exactly 8,388,608 UTF-8 export bytes and rejects 8,388,609 with EXPORT_TOO_LARGE without compression, partial output or source mutation', () => {
    expect(MAX_ARCHIVE_BYTES).toBe(8_388_608);
    const source = {
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      hashAlgorithm: 'canonical-json-sha256-v1',
      engineVersion: M6_ENGINE_VERSION,
      contentManifestHash: `sha256:${'a'.repeat(64)}`,
      checksum: `sha256:${'b'.repeat(64)}`,
      exportedAtEpochMs: 0,
      state: {},
      objectiveHistory: {},
      padding: '',
    } as unknown as M6PortableArchive;
    const baseBytes = new TextEncoder().encode(JSON.stringify(source)).byteLength;
    const exact = { ...source, padding: 'x'.repeat(MAX_ARCHIVE_BYTES - baseBytes) } as unknown as M6PortableArchive;
    const exactText = serializeM6PortableArchive(exact);
    expect(new TextEncoder().encode(exactText).byteLength).toBe(8_388_608);
    expect(exactText).toBe(JSON.stringify(exact));
    expect((JSON.parse(exactText) as { padding: string }).padding.length).toBe(MAX_ARCHIVE_BYTES - baseBytes);
    expect(exactText.startsWith('{"format":"shinobi-chronicles-save"')).toBe(true);

    const over = { ...exact, padding: `${(exact as unknown as { padding: string }).padding}x` } as unknown as M6PortableArchive;
    const overBefore = canonicalJson(over);
    let partial: string | undefined;
    let caught: unknown;
    try {
      partial = serializeM6PortableArchive(over);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ArchiveError);
    expect((caught as ArchiveError).code).toBe('EXPORT_TOO_LARGE');
    expect(partial).toBeUndefined();
    expect(canonicalJson(over)).toBe(overBefore);
    expect((over as unknown as { padding: string }).padding.length).toBe(MAX_ARCHIVE_BYTES - baseBytes + 1);
    expect(exact.objectiveHistory).toBe(source.objectiveHistory);
    expect(exact.state).toBe(source.state);
  });

  it('[M6-P-10] keeps M5 sandbox lifespanScaleBp across archive round-trips and defaults', () => {
    const parsedRich = parseM6PortableArchive(data.richText, OPTIONS);
    expect(parsedRich.state.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 2_500 });
    const defaultText = serializeM6PortableArchive(createM6PortableArchive(
      data.fresh, 1_700_000_000_000, data.fresh.events, OPTIONS,
    ));
    expect(parseM6PortableArchive(defaultText, OPTIONS).state.sandbox)
      .toEqual({ settingsVersion: 1, lifespanScaleBp: 10_000 });
  });

  it('[M6-P-01] property: archive, store and export/import round-trips preserve the canonical hash and civics across generated seeds', { timeout: 120_000 }, async () => {
    const samples: string[] = [];
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^m6-rt-[a-z0-9]{1,6}$/), async (seed) => {
        samples.push(seed);
        const state = createM6World({ seed, registry: REGISTRY });
        const archive = createM6PortableArchive(state, 1_700_000_000_000, state.events, OPTIONS);
        const parsed = parseM6PortableArchive(serializeM6PortableArchive(archive), OPTIONS);
        expect(hashM6WorldState(parsed.state)).toBe(hashM6WorldState(state));
        expect(hashCanonical(parsed.state)).toBe(hashCanonical(state));
        expect(parsed.state.civics).toEqual(state.civics);
        expect(parsed.state.sandbox).toEqual(state.sandbox);
        expect(parsed.objectiveEvents).toEqual(state.events);

        const factory = new IDBFactory();
        const dbName = `m6-rt-prop-${seed}`;
        const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 10 });
        await store.save(state, state.events, REGISTRY, { expectedPreviousRevision: null });
        store.close();
        const reopened = openM6SaveStore({ indexedDB: factory, dbName, now: () => 20 });
        const loaded = await reopened.loadM6(state.worldId, REGISTRY);
        expect(loaded.status).toBe('loaded');
        if (loaded.status === 'loaded') {
          expect(hashM6WorldState(loaded.state)).toBe(hashM6WorldState(state));
          expect(loaded.state.civics).toEqual(state.civics);
          expect(loaded.state.events).toEqual(state.events);
        }
        const exported = await reopened.exportPortableArchive(state.worldId, REGISTRY, 30);
        reopened.close();
        const fresh = openM6SaveStore({
          indexedDB: new IDBFactory(), dbName: `m6-rt-prop-${seed}-import`, now: () => 40,
        });
        const installed = await fresh.installPortableArchive(exported, REGISTRY);
        fresh.close();
        expect(hashM6WorldState(installed)).toBe(hashM6WorldState(state));
        expect(installed.civics).toEqual(state.civics);
      }),
      { seed: 20261217, numRuns: 3 },
    );
    expect(samples).toHaveLength(3);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });
});

describe('M6 migration (M6-P-05)', () => {
  it('[M6-P-05] migrates the frozen M5 portable fixture (fresh M5 source) with preserved source bytes, unique v6 marker and civics equality', () => {
    const { m5Fixture, m5FixtureText } = data;
    const beforeState = canonicalJson(m5Fixture.state);
    const beforeEvents = canonicalJson(m5Fixture.objectiveEvents);
    const migration = migrateM5WorldToM6(m5Fixture.state, m5Fixture.objectiveEvents, { registry: REGISTRY });
    expect(canonicalJson(m5Fixture.state)).toBe(beforeState);
    expect(canonicalJson(m5Fixture.objectiveEvents)).toBe(beforeEvents);
    assertMigrationInvariants(migration, m5Fixture.state.worldId, m5Fixture.objectiveEvents);
    expect(sha256(m5FixtureText)).toBe('d69432004c35f77300ec5d5b9096566e8c3247afa165b9f27f2e17eb5448d44b');
    expect(migration.state.politics.clans.map((clan) => clan.clanId).sort(compareStableIds)).toEqual(
      m5Fixture.state.politics.clans.map((clan) => clan.clanId).sort(compareStableIds),
    );
  });

  it('[M6-P-05] round-trips the migrated fresh M5 fixture and rejects resealed clan tampering without writing storage', async () => {
    const { m5Fixture } = data;
    const migration = migrateM5WorldToM6(m5Fixture.state, m5Fixture.objectiveEvents, { registry: REGISTRY });
    expect(migration.state.origin).toBe(`migrated:${migration.migrationId}`);
    expect(migration.state.politics.clans.map((clan) => clan.clanId).sort(compareStableIds))
      .toEqual([...M5_CLAN_IDS].sort(compareStableIds));
    const archive = createM6PortableArchive(migration.state, 1_700_000_000_000, migration.history.events, OPTIONS);
    const text = serializeM6PortableArchive(archive);
    const parsed = parseM6PortableArchive(text, OPTIONS);
    expect(hashM6WorldState(parsed.state)).toBe(hashM6WorldState(migration.state));
    expect(hashCanonical(parsed.state)).toBe(hashCanonical(migration.state));
    expect(hashCanonical(validateM6ArchiveState(parsed.state, parsed.history, OPTIONS)))
      .toBe(hashCanonical(migration.state));
    expect(parsed.objectiveEvents).toEqual(migration.history.events);

    // Portable envelopes carry no durable header; re-seal the outer state checksum and
    // portable history checksum so rejection is caused by the clan refinement, not a checksum.
    const sealTampered = (mutate: (state: M6WorldState) => void): string => {
      const copy = JSON.parse(text) as {
        checksum: string;
        state: M6WorldState;
        objectiveHistory: { checksum: string; [key: string]: unknown };
      };
      mutate(copy.state);
      copy.checksum = hashCanonical(copy.state);
      const historyBody = { ...copy.objectiveHistory };
      delete (historyBody as { checksum?: string }).checksum;
      copy.objectiveHistory.checksum = m6PortableHistoryChecksum(
        historyBody as unknown as Parameters<typeof m6PortableHistoryChecksum>[0],
      );
      return JSON.stringify(copy);
    };
    const tamperedTexts = [
      sealTampered((state) => {
        state.politics.clans = state.politics.clans
          .filter((clan) => clan.clanId !== 'shinobi-m5:clan-2') as never;
        const remainingClanIds = new Set(state.politics.clans.map((clan) => clan.clanId));
        state.politics.clanMemberships = state.politics.clanMemberships
          .filter((membership) => remainingClanIds.has(membership.clanId)) as never;
      }),
      sealTampered((state) => {
        state.politics.clans = state.politics.clans.map((clan) =>
          clan.clanId === 'shinobi-m5:clan-2' ? { ...clan, clanId: 'toString' as never } : clan) as never;
        state.politics.clanMemberships = state.politics.clanMemberships.map((membership) =>
          membership.clanId === 'shinobi-m5:clan-2'
            ? { ...membership, clanId: 'toString' as never }
            : membership) as never;
      }),
    ];
    const expectedMessage = 'A migrated M6 world must keep exactly the 2 frozen M3 clan IDs or the 4 frozen M5 clan IDs';

    const factory = new IDBFactory();
    const dbName = 'm6-store-migrated-clan-tamper';
    const existing = data.fresh;
    const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 75 });
    await store.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
    const before = await snapshotM6Raw(factory, dbName);
    for (const tamperedText of tamperedTexts) {
      let caught: unknown;
      try {
        parseM6PortableArchive(tamperedText, OPTIONS);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ArchiveError);
      expect((caught as ArchiveError).code).toBe('IMPORT_INVALID_STATE');
      expect((caught as ArchiveError).message).toContain(expectedMessage);

      let installCaught: unknown;
      try {
        await store.installPortableArchive(tamperedText, REGISTRY);
      } catch (error) {
        installCaught = error;
      }
      expect(installCaught).toBeInstanceOf(ArchiveError);
      expect((installCaught as ArchiveError).code).toBe('IMPORT_INVALID_STATE');
      expect((installCaught as ArchiveError).message).toContain(expectedMessage);
    }
    const loaded = await store.loadM6(existing.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(existing));
    expect(await snapshotM6Raw(factory, dbName)).toEqual(before);
    expect(await store.loadM6(migration.state.worldId, REGISTRY)).toEqual({ status: 'empty' });
    store.close();
  });

  it('[M6-P-05] migrates a migrated M5 world deterministically, idempotently and changes identity when the source advances', () => {
    const { m5Source, m5SourceAdvanced } = data;
    const sourceStateBefore = canonicalJson(m5Source.state);
    const sourceEventsBefore = canonicalJson(m5Source.history.events);
    const first = migrateM5WorldToM6(m5Source.state, m5Source.history.events, { registry: REGISTRY });
    const second = migrateM5WorldToM6(m5Source.state, m5Source.history.events, { registry: REGISTRY });
    expect(canonicalJson(m5Source.state)).toBe(sourceStateBefore);
    expect(canonicalJson(m5Source.history.events)).toBe(sourceEventsBefore);
    assertMigrationInvariants(first, m5Source.state.worldId, m5Source.history.events);
    expect(hashM6WorldState(second.state)).toBe(hashM6WorldState(first.state));
    expect(hashCanonical(second.state)).toBe(hashCanonical(first.state));
    expect(second.state.worldId).toBe(first.state.worldId);
    expect(second.migrationId).toBe(first.migrationId);
    expect(second.history.checksum).toBe(first.history.checksum);
    expect(second.header.checksum).toBe(first.header.checksum);
    expect(second.marker).toEqual(first.marker);

    const advanced = migrateM5WorldToM6(m5SourceAdvanced.state, m5SourceAdvanced.events, { registry: REGISTRY });
    assertMigrationInvariants(advanced, m5Source.state.worldId, m5SourceAdvanced.events);
    expect(advanced.sourceWorldId).toBe(first.sourceWorldId);
    expect(advanced.sourceHistoryDigest).not.toBe(first.sourceHistoryDigest);
    expect(advanced.migrationId).not.toBe(first.migrationId);
    expect(advanced.state.worldId).not.toBe(first.state.worldId);
    expect(advanced.state.origin).not.toBe(first.state.origin);
  });

  it('[M6-P-05] migrates the frozen M4 and M3 fixtures through the frozen migrators into schema-8 worlds', () => {
    const { m4Contents } = data;
    const m4Intermediate = migrateM4WorldToM5(m4Contents.state, m4Contents.objectiveEvents, { registry: M5_REGISTRY });
    const m4Migration = migrateM4WorldToM6(m4Contents.state, m4Contents.objectiveEvents, { registry: REGISTRY });
    expect(m4Migration.history.events.slice(0, m4Contents.objectiveEvents.length)).toEqual(m4Contents.objectiveEvents);
    assertMigrationInvariants(m4Migration, m4Intermediate.state.worldId, m4Intermediate.history.events);

    const m3Contents = parseM3PortableArchive(fixtureText('m3-portable-archive.json'), createM3MapRegistry());
    const m3Intermediate = migrateM3WorldToM5(m3Contents.state, m3Contents.objectiveEvents, { registry: M5_REGISTRY });
    const m3Migration = migrateM3WorldToM6(m3Contents.state, m3Contents.objectiveEvents, { registry: REGISTRY });
    expect(m3Migration.history.events.slice(0, m3Contents.objectiveEvents.length)).toEqual(m3Contents.objectiveEvents);
    assertMigrationInvariants(m3Migration, m3Intermediate.state.worldId, m3Intermediate.history.events);
  });

  it('[M6-P-05] migrates the M2, M1 and M0 fixture chains while preserving their source history', () => {
    const m2Registry = createM1Registry();
    expect(m2Registry.manifest().packs.length).toBeGreaterThan(0);
    let m2State = createM2WorldForChain();
    const advanced = executeCommand(m2State, {
      commandId: 'm6-chain-m2-advance-1',
      actorId: m2State.controllerId,
      expectedRevision: m2State.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    expect(advanced.result.status).toBe('applied');
    m2State = advanced.state;
    const m2Snapshot = normalizeM2Source(m2State, m2State.events);
    const m2Intermediate = migrateM2SourceToM5(m2Snapshot, { registry: M5_REGISTRY });
    const m2Migration = migrateM2SourceToM6(m2Snapshot);
    expect(m2Migration.history.events.slice(0, m2State.events.length)).toEqual(m2State.events);
    assertMigrationInvariants(m2Migration, m2Intermediate.state.worldId, m2Intermediate.history.events);

    const m1Raw = JSON.parse(fixtureText('m1-v2-save.json')) as Parameters<typeof reBindM1Fixture>[0];
    const m1Archive = reBindM1Fixture(m1Raw);
    const m1Validated = validateM1Archive(m1Archive);
    const m1Intermediate = migrateM1ArchiveToM5(m1Archive, { registry: M5_REGISTRY });
    const m1Migration = migrateM1ArchiveToM6(m1Archive);
    expect(m1Migration.history.events.slice(0, m1Validated.state.events.length)).toEqual(m1Validated.state.events);
    assertMigrationInvariants(m1Migration, m1Intermediate.state.worldId, m1Intermediate.history.events);

    const m0Raw = JSON.parse(fixtureText('m0-v1-save.json')) as unknown;
    const m0Validated = validateM0Archive(m0Raw);
    const m0Intermediate = migrateM0ArchiveToM5(m0Raw, { registry: M5_REGISTRY });
    const m0Migration = migrateM0ArchiveToM6(m0Raw);
    expect(m0Migration.history.events.slice(0, m0Validated.state.events.length)).toEqual(m0Validated.state.events);
    assertMigrationInvariants(m0Migration, m0Intermediate.state.worldId, m0Intermediate.history.events);
  });

  it('[M6-P-05] property: migration is deterministic, idempotent and leaves generated M4 sources untouched', { timeout: 120_000 }, () => {
    const samples: string[] = [];
    fc.assert(
      fc.property(fc.stringMatching(/^m6-prop-[a-z0-9]{1,6}$/), (seed) => {
        samples.push(seed);
        const source = createM4World({ seed, registry: M4_REGISTRY });
        const sourceBefore = structuredClone(source);
        const first = migrateM4WorldToM6(source, source.events, { registry: REGISTRY });
        const second = migrateM4WorldToM6(source, source.events, { registry: REGISTRY });
        expect(source).toEqual(sourceBefore);
        expect(hashM6WorldState(second.state)).toBe(hashM6WorldState(first.state));
        expect(hashCanonical(second.state)).toBe(hashCanonical(first.state));
        expect(second.state.worldId).toBe(first.state.worldId);
        expect(second.migrationId).toBe(first.migrationId);
        expect(second.history.checksum).toBe(first.history.checksum);
        expect(second.header.checksum).toBe(first.header.checksum);
        expect(first.state.civics).toEqual(initialCivicsOf(first.state));
      }),
      { seed: 20261217, numRuns: 3 },
    );
    expect(samples).toHaveLength(3);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });
});

function createM2WorldForChain() {
  // M2 world creation is the frozen `createWorld` engine entry (schema 4).
  return createWorld({ seed: 'm6-chain-m2', registry: createM1Registry() });
}

describe('M6 corruption import (M6-P-03)', () => {
  it('[M6-P-03] rejects checksum, truncation, version, illegal civics references and conservation failures without resetting state', () => {
    const { richText } = data;
    const archive = JSON.parse(richText) as {
      format: string;
      formatVersion: number;
      engineVersion: string;
      checksum: string;
      state: M6WorldState;
      objectiveHistory: M6PortableHistoryV5;
    };

    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({ ...archive, checksum: `sha256:${'0'.repeat(64)}` }), OPTIONS)))
      .toBe('IMPORT_CHECKSUM_MISMATCH');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({
      ...archive,
      objectiveHistory: { ...archive.objectiveHistory, checksum: `sha256:${'0'.repeat(64)}` },
    }), OPTIONS))).toBe('IMPORT_CHECKSUM_MISMATCH');
    expect(codeOf(() => parseM6PortableArchive(richText.slice(0, Math.floor(richText.length / 2)), OPTIONS)))
      .toBe('IMPORT_INVALID_JSON');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({ ...archive, engineVersion: '0.7.0' }), OPTIONS)))
      .toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({
      ...archive, state: { ...archive.state, schemaVersion: 7 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({
      ...archive, objectiveHistory: { ...archive.objectiveHistory, formatVersion: 4 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({ ...archive, formatVersion: 2 }), OPTIONS)))
      .toBe('IMPORT_INVALID_FORMAT');

    const sealed = (mutate: (state: M6WorldState) => void, label: string, pattern: RegExp): void => {
      const copy = structuredClone(archive);
      mutate(copy.state);
      copy.checksum = hashCanonical(copy.state);
      let caught: unknown;
      try {
        parseM6PortableArchive(JSON.stringify(copy), OPTIONS);
      } catch (error) {
        caught = error;
      }
      expect(caught, `${label}: expected ArchiveError`).toBeInstanceOf(ArchiveError);
      const error = caught as ArchiveError;
      expect(error.code, `${label}: ${error.message}`).toBe('IMPORT_INVALID_STATE');
      expect(error.message, label).toMatch(pattern);
    };

    sealed((state) => {
      state.civics.institutions[0]!.blueprintId = 'shinobi-m6:blueprint-unknown' as never;
    }, 'unknown blueprint', /blueprint/i);
    sealed((state) => {
      state.civics.wars.push({
        warId: formatSequenceId('war', 1),
        aggressorNationId: 'nation_zzzzzz',
        defenderNationId: state.civics.nations[1]!.nationId,
        declaredMonthIndex: state.clock.monthIndex,
        score: 0,
        cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
        vacantMonthsA: 0,
        vacantMonthsD: 0,
      });
      state.civics.nextWarSerial = 2;
    }, 'unknown nation', /nation|belligerent/i);
    sealed((state) => {
      state.economy.settlements[0]!.population += 1;
    }, 'population sum', /6000|population|casualties/i);
    sealed((state) => {
      const currencyAccount = state.economy.accounts.find((account) =>
        account.kind === 'settlement' && account.resourceId === 'shinobi-m3:resource-currency')!;
      currencyAccount.balance += 1;
      state.economy.ledgerCheckpoint.balancesByAccountId[currencyAccount.accountId] =
        (state.economy.ledgerCheckpoint.balancesByAccountId[currencyAccount.accountId] ?? 0) + 1;
    }, 'currency total', /144|currency|reconcile/i);
    expect(M6_INITIAL_TOTAL_POPULATION).toBe(6_000);
    expect(M6_TOTAL_CURRENCY).toBe(144);
  });

  it('[M6-P-03] rejects resealed unknown event types, missing payload fields and boundary marker tampering', () => {
    const { richText } = data;
    const archive = JSON.parse(richText) as {
      state: M6WorldState;
      objectiveHistory: M6PortableHistoryV5 & { events: Record<string, unknown>[] };
    };
    const sealEvents = (mutate: (events: Record<string, unknown>[]) => void, label: string, pattern: RegExp): void => {
      const copy = structuredClone(archive) as unknown as {
        state: unknown;
        objectiveHistory: { events: Record<string, unknown>[]; checksum: string; [key: string]: unknown };
      };
      mutate(copy.objectiveHistory.events);
      const body: Record<string, unknown> = { ...copy.objectiveHistory };
      delete body.checksum;
      copy.objectiveHistory.checksum = m6PortableHistoryChecksum(
        body as unknown as Parameters<typeof m6PortableHistoryChecksum>[0],
      );
      let caught: unknown;
      try {
        parseM6PortableArchive(JSON.stringify(copy), OPTIONS);
      } catch (error) {
        caught = error;
      }
      expect(caught, `${label}: expected ArchiveError`).toBeInstanceOf(ArchiveError);
      const error = caught as ArchiveError;
      expect(error.code, `${label}: ${error.message}`).toBe('IMPORT_INVALID_STATE');
      expect(error.message, label).toMatch(pattern);
    };
    sealEvents((events) => {
      const index = events.findIndex((event) => event.type !== 'world_upgraded');
      events[index] = { ...events[index]!, type: 'unknown_m6_event_type' };
    }, 'unknown event type', /invalid|unknown|event/i);
    sealEvents((events) => {
      const index = events.findIndex((event) => event.type === 'knowledge_invented'
        && typeof event.sequence === 'number' && event.sequence >= data.rich.worldUpgradedSequence);
      const payload = { ...(events[index]!.payload as Record<string, unknown>) };
      delete payload.knowledgeId;
      events[index] = { ...events[index]!, payload };
    }, 'missing payload field', /invalid|knowledge/i);
    sealEvents((events) => {
      const markerIndex = data.rich.worldUpgradedSequence - data.rich.archiveFloorSequence;
      const next = events[markerIndex + 1]!;
      events[markerIndex] = {
        ...next,
        sequence: data.rich.worldUpgradedSequence,
        id: formatSequenceId('evt', data.rich.worldUpgradedSequence),
      };
    }, 'missing v6 marker', /world_upgraded|marker|must hold|invalid/i);
    sealEvents((events) => {
      const markerIndex = data.rich.worldUpgradedSequence - data.rich.archiveFloorSequence;
      const marker = events[markerIndex]!;
      const lastIndex = events.length - 1;
      events[lastIndex] = {
        ...marker,
        sequence: data.rich.eventSequence,
        id: formatSequenceId('evt', data.rich.eventSequence),
        monthIndex: data.rich.clock.monthIndex,
      };
    }, 'extra v6 marker', /world_upgraded|marker/i);
  });

  it('[M6-P-03] leaves stored worlds byte-identical when each corruption class is rejected', async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-store-corrupt';
    const existing = data.fresh;
    const exported = data.rich;
    const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 75 });
    await store.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
    const before = await snapshotM6Raw(factory, dbName);

    const temp = openM6SaveStore({ indexedDB: new IDBFactory(), dbName: 'm6-store-corrupt-temp', now: () => 1 });
    await temp.save(exported, exported.events, REGISTRY, { expectedPreviousRevision: null });
    const text = await temp.exportPortableArchive(exported.worldId, REGISTRY, 1);
    temp.close();
    const parsed = JSON.parse(text) as {
      checksum: string;
      state: M6WorldState;
      objectiveHistory: M6PortableHistoryV5;
    };

    const corruptChecksum = JSON.stringify({ ...parsed, checksum: `sha256:${'0'.repeat(64)}` });
    const truncated = text.slice(0, 50);
    const wrongVersion = JSON.stringify({ ...parsed, engineVersion: '0.7.0' });
    const badBlueprint = structuredClone(parsed);
    badBlueprint.state.civics.institutions[0]!.blueprintId = 'shinobi-m6:blueprint-unknown' as never;
    badBlueprint.checksum = hashCanonical(badBlueprint.state);
    const badPopulation = structuredClone(parsed);
    badPopulation.state.economy.settlements[0]!.population += 1;
    badPopulation.checksum = hashCanonical(badPopulation.state);
    const badCurrency = structuredClone(parsed);
    const currencyAccount = badCurrency.state.economy.accounts.find((account) =>
      account.kind === 'settlement' && account.resourceId === 'shinobi-m3:resource-currency')!;
    currencyAccount.balance += 1;
    badCurrency.state.economy.ledgerCheckpoint.balancesByAccountId[currencyAccount.accountId] =
      (badCurrency.state.economy.ledgerCheckpoint.balancesByAccountId[currencyAccount.accountId] ?? 0) + 1;
    badCurrency.checksum = hashCanonical(badCurrency.state);

    const corruptInputs = [
      corruptChecksum,
      truncated,
      wrongVersion,
      JSON.stringify(badBlueprint),
      JSON.stringify(badPopulation),
      JSON.stringify(badCurrency),
    ];
    for (const corrupt of corruptInputs) {
      let caught: unknown;
      try {
        await store.installPortableArchive(corrupt, REGISTRY);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ArchiveError);
    }

    const loaded = await store.loadM6(existing.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(existing));
    expect(await snapshotM6Raw(factory, dbName)).toEqual(before);
    expect(await store.loadM6(exported.worldId, REGISTRY)).toEqual({ status: 'empty' });
    store.close();
  });

  it('[M6-P-03] property: generated single-point corruptions are rejected or preserve the state hash', () => {
    const propertyWorld = data.fresh;
    const baseText = serializeM6PortableArchive(createM6PortableArchive(
      propertyWorld, 1_700_000_000_000, propertyWorld.events, OPTIONS,
    ));
    const baseJson = JSON.parse(baseText) as JsonObject;
    const baseHash = hashM6WorldState(propertyWorld);
    const baseCanonicalHash = hashCanonical(propertyWorld);
    const keyLocations: KeyLocation[] = [];
    const numberPaths: JsonPath[] = [];
    collectKeyLocations(baseJson, [], keyLocations);
    collectNumberPaths(baseJson, [], numberPaths);
    const eventCount = (baseJson.objectiveHistory as { events: unknown[] }).events.length;
    const operators: readonly OperatorId[] = [
      'truncate', 'delete-key', 'flip-char', 'number-increment', 'unknown-event-type',
    ];
    const hits: Record<OperatorId, number> = {
      truncate: 0, 'delete-key': 0, 'flip-char': 0, 'number-increment': 0, 'unknown-event-type': 0,
    };

    fc.assert(
      fc.property(
        fc.constantFrom(...operators),
        fc.integer({ min: 0, max: baseText.length - 1 }),
        fc.integer({ min: 0, max: keyLocations.length - 1 }),
        fc.integer({ min: 0, max: 7 }),
        fc.integer({ min: 0, max: numberPaths.length - 1 }),
        fc.integer({ min: 0, max: eventCount - 1 }),
        (operator, charIndex, keyIndex, flipVariant, numberIndex, eventIndex) => {
          hits[operator] += 1;
          const mutated = corruptArchiveText(operator, baseText, baseJson, keyLocations, numberPaths, {
            charIndex, keyIndex, flipVariant, numberIndex, eventIndex,
          });
          expect(mutated).not.toBe(baseText);
          try {
            const parsed = parseM6PortableArchive(mutated, OPTIONS);
            expect(hashM6WorldState(parsed.state)).toBe(baseHash);
            expect(hashCanonical(parsed.state)).toBe(baseCanonicalHash);
          } catch (error) {
            expect(error).toBeInstanceOf(ArchiveError);
          }
        },
      ),
      { seed: 20261217, numRuns: 40 },
    );
    for (const operator of operators) {
      expect(hits[operator], `operator ${operator} must be generated at least once`).toBeGreaterThan(0);
    }
  });

  it('[M6-P-03] property: failed corrupt store imports never write or reset existing saves', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-store-corrupt-prop';
    const existing = data.fresh;
    const baseWorld = data.fresh;
    const baseText = serializeM6PortableArchive(createM6PortableArchive(
      baseWorld, 1_700_000_000_000, baseWorld.events, OPTIONS,
    ));
    const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 5 });
    await store.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
    const hits = { truncate: 0, flip: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('truncate' as const, 'flip' as const),
        fc.integer({ min: 1, max: baseText.length - 1 }),
        fc.integer({ min: 0, max: 7 }),
        async (operator, index, variant) => {
          hits[operator] += 1;
          const corrupt = operator === 'truncate'
            ? baseText.slice(0, index)
            : flipArchiveChar(baseText, index, variant);
          const before = JSON.stringify(await snapshotM6Raw(factory, dbName));
          let resolved: M6WorldState | undefined;
          try {
            resolved = await store.installPortableArchive(corrupt, REGISTRY);
          } catch (error) {
            expect(error).toBeInstanceOf(ArchiveError);
          }
          expect(JSON.stringify(await snapshotM6Raw(factory, dbName))).toBe(before);
          if (resolved !== undefined) {
            expect(hashM6WorldState(resolved)).toBe(hashM6WorldState(baseWorld));
          }
        },
      ),
      { seed: 20261217, numRuns: 6 },
    );
    expect(hits.truncate).toBeGreaterThan(0);
    expect(hits.flip).toBeGreaterThan(0);
    const loaded = await store.loadM6(existing.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(existing));
    store.close();
  });
});

describe('M6 interrupted writes (M6-P-02)', () => {
  it('[M6-P-02] fails save writes atomically, keeps the previous head/civics/economy and allows a retry', { timeout: 120_000 }, async () => {
    const base = createM6World({ seed: 'm6-interrupt-save', registry: REGISTRY });
    const middle = advanceM6(base);
    const next = advanceM6(middle);
    expect([base.revision, middle.revision, next.revision]).toEqual([0, 1, 2]);
    expect(middle.civics).not.toEqual(base.civics);
    expect(middle.economy).not.toEqual(base.economy);

    for (const targetStore of ['m6Worlds', 'm6Checkpoints'] as const) {
      const factory = new IDBFactory();
      const dbName = `m6-interrupt-${targetStore}`;
      const seeded = openM6SaveStore({ indexedDB: factory, dbName, now: () => 10 });
      await seeded.save(base, base.events, REGISTRY, { expectedPreviousRevision: null });
      await seeded.save(middle, middle.events, REGISTRY, { expectedPreviousRevision: base.revision });
      seeded.close();
      const before = await snapshotM6Raw(factory, dbName);
      const error = new Error(`simulated M6 ${targetStore} write failure`);
      const failing = openM6SaveStore({
        indexedDB: failObjectStoreWrites(factory, targetStore, error),
        dbName,
        now: () => 100,
      });
      let caught: unknown;
      try {
        await failing.save(next, next.events, REGISTRY, { expectedPreviousRevision: middle.revision });
      } catch (thrown) {
        caught = thrown;
      }
      failing.close();
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toBe(error.message);
      const after = await snapshotM6Raw(factory, dbName);
      expect(after).toEqual(before);

      const clean = openM6SaveStore({ indexedDB: factory, dbName, now: () => 200 });
      const loaded = await clean.loadM6(base.worldId, REGISTRY);
      expect(loaded.status).toBe('loaded');
      if (loaded.status === 'loaded') {
        expect(loaded.revision).toBe(middle.revision);
        expect(hashM6WorldState(loaded.state)).toBe(hashM6WorldState(middle));
        expect(loaded.state.civics).toEqual(middle.civics);
        expect(loaded.state.economy).toEqual(middle.economy);
        expect(loaded.state.events).toEqual(middle.events);
        expect(loaded.state.commandLog).toEqual(middle.commandLog);
        expect(loaded.state.events).toHaveLength(middle.events.length);
      }
      clean.close();
    }
  });

  it('[M6-P-02] retries a failed save in the same session and keeps revision increments correct', { timeout: 120_000 }, async () => {
    const base = createM6World({ seed: 'm6-interrupt-retry', registry: REGISTRY });
    const middle = advanceM6(base);
    const factory = new IDBFactory();
    const dbName = 'm6-interrupt-retry';
    const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await store.save(base, base.events, REGISTRY, { expectedPreviousRevision: null });
    store.close();

    const failing = openM6SaveStore({
      indexedDB: failOnNthObjectStoreWrites(factory, 'm6Worlds', new Error('one-shot failure'), 1),
      dbName,
      now: () => 20,
    });
    await expect(failing.save(middle, middle.events, REGISTRY, { expectedPreviousRevision: base.revision }))
      .rejects.toThrow('one-shot failure');
    const outcome = await failing.save(middle, middle.events, REGISTRY, {
      expectedPreviousRevision: base.revision,
    });
    expect(outcome.worldId).toBe(base.worldId);
    expect(outcome.revision).toBe(middle.revision);
    expect(outcome.checksum).toBe(hashCanonical(middle));
    const loaded = await failing.loadM6(base.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashCanonical(loaded.state)).toBe(hashCanonical(middle));
      expect(loaded.revision).toBe(middle.revision);
    }
    failing.close();
  });

  it('[M6-P-02] recovers a damaged head from the previous checkpoint, quarantines it and never overwrites an unrecoverable head', { timeout: 120_000 }, async () => {
    const base = createM6World({ seed: 'm6-interrupt-recover', registry: REGISTRY });
    const middle = advanceM6(base);
    const factory = new IDBFactory();
    const dbName = 'm6-interrupt-recover';
    const seeded = openM6SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await seeded.save(base, base.events, REGISTRY, { expectedPreviousRevision: null });
    await seeded.save(middle, middle.events, REGISTRY, { expectedPreviousRevision: base.revision });
    seeded.close();
    const damaged = {
      worldId: base.worldId,
      revision: 99,
      savedAtEpochMs: 999,
      state: { corrupted: true },
      stateChecksum: `sha256:${'0'.repeat(64)}`,
      header: { corrupted: true },
      history: { corrupted: true },
    };
    await putM6Head(factory, dbName, damaged);

    const clean = openM6SaveStore({ indexedDB: factory, dbName, now: () => 20 });
    const recovered = await clean.loadM6(base.worldId, REGISTRY);
    expect(recovered.status).toBe('recovered');
    if (recovered.status === 'recovered') {
      expect(recovered.quarantined).toBe(true);
      expect(recovered.revision).toBe(base.revision);
      expect(hashM6WorldState(recovered.state)).toBe(hashM6WorldState(base));
    }
    clean.close();
    const raw = await snapshotM6Raw(factory, dbName);
    expect(raw.m6Quarantine).toHaveLength(1);
    expect((raw.m6Quarantine[0] as { record: unknown }).record).toEqual(damaged);

    const noCheckpointFactory = new IDBFactory();
    const noCheckpointDb = 'm6-interrupt-no-checkpoint';
    const onlyHead = openM6SaveStore({ indexedDB: noCheckpointFactory, dbName: noCheckpointDb, now: () => 10 });
    await onlyHead.save(base, base.events, REGISTRY, { expectedPreviousRevision: null });
    onlyHead.close();
    await deleteM6Checkpoints(noCheckpointFactory, noCheckpointDb);
    await putM6Head(noCheckpointFactory, noCheckpointDb, damaged);
    const beforeCorrupt = await snapshotM6Raw(noCheckpointFactory, noCheckpointDb);
    const reader = openM6SaveStore({ indexedDB: noCheckpointFactory, dbName: noCheckpointDb, now: () => 20 });
    const corrupt = await reader.loadM6(base.worldId, REGISTRY);
    expect(corrupt.status).toBe('corrupt');
    if (corrupt.status === 'corrupt') expect(corrupt.problems.length).toBeGreaterThan(0);
    reader.close();
    expect(await snapshotM6Raw(noCheckpointFactory, noCheckpointDb)).toEqual(beforeCorrupt);
    const rawAfter = await snapshotM6Raw(noCheckpointFactory, noCheckpointDb);
    expect(rawAfter.m6Quarantine).toHaveLength(0);
    expect((rawAfter.m6Worlds[0] as { revision: number }).revision).toBe(99);
  });

  it('[M6-P-02] interrupts a stored M5 migration atomically with no M6 partial write and an untouched M5 source', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const source = data.m5Source;
    const m5Store = openM5SaveStore({ indexedDB: factory, now: () => 10 });
    await m5Store.save(source.state, source.history.events, M5_REGISTRY, { expectedPreviousRevision: null });
    m5Store.close();
    const m5Before = await snapshotStoresRaw(factory, 'shinobi-chronicles-m5', ['m5Worlds', 'm5Checkpoints', 'm5Quarantine']);
    const dbName = 'm6-interrupt-migrate';
    const probe = openM6SaveStore({ indexedDB: factory, dbName, now: () => 1 });
    expect(await probe.loadM6('probe_world', REGISTRY)).toEqual({ status: 'empty' });
    probe.close();
    const m6Before = await snapshotM6Raw(factory, dbName);

    const failing = openM6SaveStore({
      indexedDB: failObjectStoreWrites(factory, 'm6Worlds', new Error('simulated M6 migration write failure')),
      dbName,
      now: () => 100,
    });
    await expect(failing.migrateStoredM5World(source.state.worldId, REGISTRY))
      .rejects.toThrow('simulated M6 migration write failure');
    failing.close();
    expect(await snapshotM6Raw(factory, dbName)).toEqual(m6Before);
    expect(await snapshotStoresRaw(factory, 'shinobi-chronicles-m5', ['m5Worlds', 'm5Checkpoints', 'm5Quarantine']))
      .toEqual(m5Before);

    const clean = openM6SaveStore({ indexedDB: factory, dbName, now: () => 200 });
    const outcome = await clean.migrateStoredM5World(source.state.worldId, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.sourceWorldId).toBe(source.state.worldId);
    const loaded = await clean.loadM6(outcome.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(outcome.state));
    clean.close();
  });
});

describe('M6 version rejection matrix (M6-P-08)', () => {
  it('[M6-P-08] frozen M2-M5 readers and validators reject M6 state, events, header and portable archives', () => {
    const { rich, richText, richArchive } = data;
    const v6Event = rich.events.find((event) =>
      (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M6_EVENT_FORMAT_VERSION
      && event.sequence > rich.worldUpgradedSequence)!;
    expect(v6Event).toBeDefined();
    const m6Header = createHeaderForRich(rich);

    expect(worldStateSchema.safeParse(rich).success).toBe(false);
    expect(worldEventSchema.safeParse(v6Event).success).toBe(false);
    expect(() => parsePortableArchive(richText)).toThrow(ArchiveError);
    expect(() => parseM2PortableSource(richText)).toThrow(ArchiveError);
    expect(() => validateM2StoredSource(
      { worldId: rich.worldId, revision: rich.revision, savedAtEpochMs: 0, archive: richArchive },
      rich.worldId,
      m6Header,
      [],
    )).toThrow(ArchiveError);

    expect(m3WorldStateSchema.safeParse(rich).success).toBe(false);
    expect(m3ArchiveEventSchema.safeParse(v6Event).success).toBe(false);
    expect(() => parseM3PortableArchive(richText, createM3MapRegistry())).toThrow(ArchiveError);

    expect(createM4WorldStateSchema(frozenM4OfficeProvinces()).safeParse(rich).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(v6Event).success).toBe(false);
    expect(() => validateM4PortableHistoryV3(richArchive.objectiveHistory)).toThrow(ArchiveError);
    expect(() => parseM4PortableArchive(richText, { officeProvinceById: frozenM4OfficeProvinces() }))
      .toThrow(ArchiveError);

    expect(validateM6DurableHeaderV5(m6Header).worldId).toBe(rich.worldId);
    expect(() => validateM6DurableHeaderV5({ ...m6Header, checksum: `sha256:${'0'.repeat(64)}` }))
      .toThrow(/checksum/i);
    expect(() => validateM4DurableHeaderV3(m6Header)).toThrow(ArchiveError);

    expect(createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(rich).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse(v6Event).success).toBe(false);
    expect(() => validateM5DurableHeaderV4(m6Header)).toThrow(ArchiveError);
    expect(() => validateM5PortableHistoryV4(richArchive.objectiveHistory)).toThrow(ArchiveError);
    expect(() => parseM5PortableArchive(richText, M5_OPTIONS)).toThrow(ArchiveError);
    expect(() => migrateM4WorldToM5(
      rich as unknown as Parameters<typeof migrateM4WorldToM5>[0],
      rich.events as unknown as Parameters<typeof migrateM4WorldToM5>[1],
      { registry: M5_REGISTRY },
    )).toThrow(ArchiveError);
  });

  it('[M6-P-08] M6 readers reject M5 state, lower versions, higher formats and missing or extra v6 markers', () => {
    const { rich, richText, richArchive, m5Fixture, m5FixtureText } = data;
    expect(codeOf(() => parseM6PortableArchive(m5FixtureText, OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(SCHEMA.safeParse(m5Fixture.state).success).toBe(false);

    const archive = JSON.parse(richText) as {
      engineVersion: string;
      formatVersion: number;
      state: M6WorldState;
      objectiveHistory: M6PortableHistoryV5;
    };
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({ ...archive, state: { ...archive.state, schemaVersion: 7 } }), OPTIONS)))
      .toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({ ...archive, state: { ...archive.state, schemaVersion: 6 } }), OPTIONS)))
      .toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({ ...archive, engineVersion: '0.7.0' }), OPTIONS)))
      .toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({
      ...archive, objectiveHistory: { ...archive.objectiveHistory, formatVersion: 4 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({
      ...archive, objectiveHistory: { ...archive.objectiveHistory, formatVersion: 6 },
    }), OPTIONS))).toBe('IMPORT_INVALID_FORMAT');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({ ...archive, formatVersion: 2 }), OPTIONS)))
      .toBe('IMPORT_INVALID_FORMAT');
    expect(codeOf(() => parseM6PortableArchive(JSON.stringify({
      ...archive, state: { ...archive.state, schemaVersion: 9 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(M6_PORTABLE_OUTER_FORMAT_VERSION).toBe(1);
    expect(richArchive.formatVersion).toBe(1);

    const body = richArchive.objectiveHistory as unknown as Record<string, unknown>;
    const sealedHistory = (mutate: (events: M6ArchiveEvent[]) => void): Record<string, unknown> => {
      const copy = structuredClone(richArchive.objectiveHistory) as unknown as Record<string, unknown>;
      const events = copy.events as M6ArchiveEvent[];
      mutate(events);
      delete copy.checksum;
      copy.checksum = m6PortableHistoryChecksum(
        copy as unknown as Parameters<typeof m6PortableHistoryChecksum>[0],
      );
      return copy;
    };
    expect(body.checksum).toBe(richArchive.objectiveHistory.checksum);

    const markerIndex = rich.worldUpgradedSequence - rich.archiveFloorSequence;
    const missing = sealedHistory((events) => {
      events[markerIndex] = events[markerIndex + 1]!;
    });
    expect(() => validateM6PortableHistoryV5(missing)).toThrow(ArchiveError);

    const extra = sealedHistory((events) => {
      const marker = events[markerIndex]!;
      events.push({
        ...marker,
        sequence: rich.eventSequence + 1,
        id: formatSequenceId('evt', rich.eventSequence + 1),
      } as M6ArchiveEvent);
    });
    expect(() => validateM6PortableHistoryV5(extra)).toThrow(ArchiveError);

    const beforeMarker = sealedHistory((events) => {
      const marker = events[markerIndex]!;
      events[0] = {
        ...marker,
        sequence: rich.archiveFloorSequence,
        id: formatSequenceId('evt', rich.archiveFloorSequence),
        monthIndex: 0,
      } as M6ArchiveEvent;
    });
    expect(() => validateM6PortableHistoryV5(beforeMarker)).toThrow(ArchiveError);

    const nonV6Suffix = sealedHistory((events) => {
      const suffixIndex = markerIndex + 1;
      events[suffixIndex] = {
        ...events[suffixIndex]!,
        eventFormatVersion: 5,
      } as unknown as M6ArchiveEvent;
    });
    expect(() => validateM6PortableHistoryV5(nonV6Suffix)).toThrow(ArchiveError);
    expect(markerIndex).toBeGreaterThan(0);
  });
});

describe('M6 store, migration and isolation (M6-P-01, M6-P-05, M6-P-06, M6-P-07, M6-P-10)', () => {
  it('[M6-P-01] saves, reopens and lists every durable field of a rich schema-8 world in shinobi-chronicles-m6 v1', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { rich } = data;
    const store = openM6SaveStore({ indexedDB: factory, now: () => 50 });
    const outcome = await store.save(rich, rich.events, REGISTRY, { expectedPreviousRevision: null });
    expect(outcome.worldId).toBe(rich.worldId);
    expect(outcome.revision).toBe(rich.revision);
    expect(outcome.checksum).toBe(hashCanonical(rich));
    await expect(store.save(rich, rich.events, REGISTRY, { expectedPreviousRevision: rich.revision + 1 }))
      .rejects.toBeInstanceOf(M6SaveConflictError);
    store.close();

    const database = await openRawDatabase(factory, M6_INDEXEDDB_DATABASE_NAME);
    try {
      expect(database.version).toBe(M6_INDEXEDDB_DATABASE_VERSION);
      expect(M6_INDEXEDDB_DATABASE_NAME).toBe('shinobi-chronicles-m6');
      expect(M6_INDEXEDDB_DATABASE_VERSION).toBe(1);
      expect(M6_INDEXEDDB_OBJECT_STORE).toBe('m6Worlds');
      const transaction = database.transaction(M6_INDEXEDDB_OBJECT_STORE, 'readonly');
      expect(transaction.objectStore(M6_INDEXEDDB_OBJECT_STORE).keyPath).toBe('worldId');
    } finally {
      database.close();
    }

    const reopened = openM6SaveStore({ indexedDB: factory, now: () => 60 });
    const loaded = await reopened.loadM6(rich.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.revision).toBe(rich.revision);
      expect(loaded.state.clock.monthIndex).toBe(rich.clock.monthIndex);
      expect(hashM6WorldState(loaded.state)).toBe(hashM6WorldState(rich));
      expect(hashCanonical(loaded.state)).toBe(hashCanonical(rich));
      expect(loaded.state.civics).toEqual(rich.civics);
      expect(loaded.state.sandbox).toEqual(rich.sandbox);
      expect(loaded.state.events).toEqual(rich.events);
      expect(new Set(loaded.state.events.map((event) => event.id)).size).toBe(loaded.state.events.length);
      expect(loaded.history.events).toEqual(rich.events);
      expect(loaded.header.formatVersion).toBe(M6_DURABLE_FORMAT_VERSION);
      expect(loaded.history.formatVersion).toBe(M6_PORTABLE_HISTORY_FORMAT_VERSION);
    }
    expect(await reopened.readArchivedEvents(rich.worldId, REGISTRY)).toEqual(rich.events);
    expect(await reopened.listWorlds(REGISTRY)).toEqual([{
      worldId: rich.worldId,
      revision: rich.revision,
      savedAtEpochMs: 50,
      compatibility: 'current',
    }]);
    reopened.close();
  });

  it('[M6-P-06] exports and installs into a fresh partition with identical canonical hash, sandbox and no duplicate events', { timeout: 120_000 }, async () => {
    const { rich } = data;
    const sourceFactory = new IDBFactory();
    const source = openM6SaveStore({ indexedDB: sourceFactory, dbName: 'm6-export-source', now: () => 10 });
    await source.save(rich, rich.events, REGISTRY, { expectedPreviousRevision: null });
    const text = await source.exportPortableArchive(rich.worldId, REGISTRY, 123);
    source.close();

    const targetFactory = new IDBFactory();
    const target = openM6SaveStore({ indexedDB: targetFactory, dbName: 'm6-export-target', now: () => 20 });
    const installed = await target.installPortableArchive(text, REGISTRY);
    expect(hashM6WorldState(installed)).toBe(hashM6WorldState(rich));
    const loaded = await target.loadM6(rich.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashCanonical(loaded.state)).toBe(hashCanonical(rich));
      expect(loaded.state.civics).toEqual(rich.civics);
      expect(loaded.state.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 2_500 });
      expect(loaded.history.events).toEqual(rich.events);
      expect(loaded.history.events.filter((event) => event.type === 'institution_founded')).toHaveLength(
        rich.events.filter((event) => event.type === 'institution_founded').length,
      );
    }
    const again = await target.installPortableArchive(text, REGISTRY);
    expect(hashM6WorldState(again)).toBe(hashM6WorldState(rich));
    expect(again.revision).toBe(rich.revision);
    const afterAgain = await target.loadM6(rich.worldId, REGISTRY);
    if (afterAgain.status === 'loaded') expect(afterAgain.history.events).toHaveLength(rich.events.length);
    target.close();
  });

  it('[M6-P-07] isolates two worlds in one partition and keeps the per-world lock read-only for a second tab', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-store-isolation';
    const worldA = data.fresh;
    const worldB = data.rich;
    const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 50 });
    await store.save(worldA, worldA.events, REGISTRY, { expectedPreviousRevision: null });
    await store.save(worldB, worldB.events, REGISTRY, { expectedPreviousRevision: null });
    const aLoaded = await store.loadM6(worldA.worldId, REGISTRY);
    const bLoaded = await store.loadM6(worldB.worldId, REGISTRY);
    expect(aLoaded.status).toBe('loaded');
    expect(bLoaded.status).toBe('loaded');
    if (aLoaded.status !== 'loaded' || bLoaded.status !== 'loaded') return;
    expect(hashCanonical(aLoaded.state)).toBe(hashCanonical(worldA));
    expect(hashCanonical(bLoaded.state)).toBe(hashCanonical(worldB));
    expect(aLoaded.state.worldId).not.toBe(bLoaded.state.worldId);
    expect((await store.listWorlds(REGISTRY)).map((item) => item.worldId).sort(compareStableIds))
      .toEqual([worldA.worldId, worldB.worldId].sort(compareStableIds));

    const advancedA = advanceM6(worldA);
    const savedA = await store.save(advancedA, advancedA.events, REGISTRY, {
      expectedPreviousRevision: worldA.revision,
    });
    expect(savedA.worldId).toBe(worldA.worldId);
    const bAfter = await store.loadM6(worldB.worldId, REGISTRY);
    expect(bAfter.status).toBe('loaded');
    if (bAfter.status === 'loaded') {
      expect(hashCanonical(bAfter.state)).toBe(hashCanonical(worldB));
      expect(bAfter.history.events).toEqual(worldB.events);
    }
    const aAfter = await store.loadM6(worldA.worldId, REGISTRY);
    expect(aAfter.status).toBe('loaded');
    if (aAfter.status === 'loaded') expect(hashCanonical(aAfter.state)).toBe(hashCanonical(advancedA));
    store.close();

    // Same-origin second tab is fenced read-only through the shared worldLock
    // port; acquire per worldId while another world stays available. Branching
    // and fork remain M8 (not applicable here).
    const holders = new Map<string, number>();
    const managerFor = (client: number): LockManager => ({
      request(name: string, options: { ifAvailable?: boolean }, callback: (lock: Lock | null) => unknown) {
        expect(options.ifAvailable).toBe(true);
        if (holders.has(name)) {
          return Promise.resolve().then(() => { callback(null); }).then(() => undefined);
        }
        holders.set(name, client);
        return Promise.resolve()
          .then(() => callback({ name, mode: 'exclusive' } as Lock))
          .then(() => undefined);
      },
    } as unknown as LockManager);
    const firstTab = createWorldLock(managerFor(1));
    const secondTab = createWorldLock(managerFor(2));
    expect(await firstTab.acquire(worldA.worldId)).toBe('owned');
    expect(await secondTab.acquire(worldA.worldId)).toBe('locked');
    expect(await secondTab.acquire(worldB.worldId)).toBe('owned');
    firstTab.release();
    secondTab.release();
  });

  it('[M6-P-05] migrates a stored M5 world atomically, preserves the M5 database bytes and is idempotent or conflicting', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const source = data.m5Source;
    const m5Store = openM5SaveStore({ indexedDB: factory, now: () => 10 });
    await m5Store.save(source.state, source.history.events, M5_REGISTRY, { expectedPreviousRevision: null });
    m5Store.close();
    const m5Before = await snapshotStoresRaw(factory, 'shinobi-chronicles-m5', ['m5Worlds', 'm5Checkpoints', 'm5Quarantine']);

    const dbName = 'm6-store-migrate-stored-m5';
    const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 1000 });
    const outcome = await store.migrateStoredM5World(source.state.worldId, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.sourceWorldId).toBe(source.state.worldId);
    expect(outcome.state.worldId).not.toBe(source.state.worldId);
    expect(outcome.state.schemaVersion).toBe(M6_SCHEMA_VERSION);
    expect(outcome.state.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 10_000 });
    expect(outcome.state.civics).toEqual(initialCivicsOf(outcome.state));
    expect(await snapshotStoresRaw(factory, 'shinobi-chronicles-m5', ['m5Worlds', 'm5Checkpoints', 'm5Quarantine']))
      .toEqual(m5Before);
    const loaded = await store.loadM6(outcome.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(outcome.state));

    const m6BeforeSecond = await snapshotM6Raw(factory, dbName);
    const second = await store.migrateStoredM5World(source.state.worldId, REGISTRY);
    expect(second.alreadyMigrated).toBe(true);
    expect(second.worldId).toBe(outcome.worldId);
    expect(second.migrationId).toBe(outcome.migrationId);
    expect(await snapshotM6Raw(factory, dbName)).toEqual(m6BeforeSecond);

    const m5Store2 = openM5SaveStore({ indexedDB: factory, now: () => 20 });
    await m5Store2.save(data.m5SourceAdvanced.state, data.m5SourceAdvanced.events, M5_REGISTRY, {
      expectedPreviousRevision: source.state.revision,
    });
    m5Store2.close();
    const m6BeforeConflict = await snapshotM6Raw(factory, dbName);
    await expect(store.migrateStoredM5World(source.state.worldId, REGISTRY))
      .rejects.toBeInstanceOf(M6MigrationConflictError);
    expect(await snapshotM6Raw(factory, dbName)).toEqual(m6BeforeConflict);
    await expect(store.migrateStoredM5World(source.state.worldId, REGISTRY))
      .rejects.toBeInstanceOf(M6MigrationConflictError);
    store.close();
  });

  it('[M6-P-05] migrates portable M5 archives idempotently and rejects a changed source without target writes', { timeout: 120_000 }, async () => {
    const source = data.m5Source;
    const baseText = serializeM5PortableArchive(createM5PortableArchive(
      source.state, 1_700_000_000_000, source.history.events, M5_OPTIONS,
    ));
    const changedText = serializeM5PortableArchive(createM5PortableArchive(
      data.m5SourceAdvanced.state,
      1_700_000_100_000,
      data.m5SourceAdvanced.events,
      M5_OPTIONS,
    ));
    const factory = new IDBFactory();
    const dbName = 'm6-store-migrate-portable-m5';
    const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 1000 });
    const outcome = await store.migratePortableM5World(baseText, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.sourceWorldId).toBe(source.state.worldId);
    const loaded = await store.loadM6(outcome.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(outcome.state));
    const second = await store.migratePortableM5World(baseText, REGISTRY);
    expect(second.alreadyMigrated).toBe(true);
    expect(second.worldId).toBe(outcome.worldId);

    const before = await snapshotM6Raw(factory, dbName);
    await expect(store.migratePortableM5World(changedText, REGISTRY))
      .rejects.toBeInstanceOf(M6MigrationConflictError);
    expect(await snapshotM6Raw(factory, dbName)).toEqual(before);
    store.close();
  });

  it('[M6-P-10] persists lifespanScaleBp across save/reopen and export/import in the store', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const store = openM6SaveStore({ indexedDB: factory, dbName: 'm6-store-sandbox', now: () => 5 });
    await store.save(data.rich, data.rich.events, REGISTRY, { expectedPreviousRevision: null });
    const text = await store.exportPortableArchive(data.rich.worldId, REGISTRY, 10);
    store.close();
    const reopened = openM6SaveStore({ indexedDB: factory, dbName: 'm6-store-sandbox', now: () => 6 });
    const loaded = await reopened.loadM6(data.rich.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.state.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 2_500 });
    }
    reopened.close();
    const other = openM6SaveStore({ indexedDB: new IDBFactory(), dbName: 'm6-store-sandbox-other', now: () => 7 });
    const imported = await other.installPortableArchive(text, REGISTRY);
    expect(imported.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 2_500 });
    other.close();
  });
});

// ---------------------------------------------------------------------------
// Test-local helpers (no production code depends on these)
// ---------------------------------------------------------------------------

interface JsonObject {
  [key: string]: unknown;
}

type JsonPath = readonly (string | number)[];

interface KeyLocation {
  readonly container: JsonPath;
  readonly key: string;
}

type OperatorId = 'truncate' | 'delete-key' | 'flip-char' | 'number-increment' | 'unknown-event-type';

interface OperatorParams {
  readonly charIndex: number;
  readonly keyIndex: number;
  readonly flipVariant: number;
  readonly numberIndex: number;
  readonly eventIndex: number;
}

const FLIP_ALPHABET = '0123456789abcdefABCDEF_{}":[ ]';

function isJsonRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectKeyLocations(value: unknown, path: JsonPath, out: KeyLocation[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectKeyLocations(item, [...path, index], out));
    return;
  }
  if (!isJsonRecord(value)) return;
  for (const key of Object.keys(value)) {
    out.push({ container: path, key });
    collectKeyLocations(value[key], [...path, key], out);
  }
}

function collectNumberPaths(value: unknown, path: JsonPath, out: JsonPath[]): void {
  if (typeof value === 'number') {
    out.push(path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectNumberPaths(item, [...path, index], out));
    return;
  }
  if (!isJsonRecord(value)) return;
  for (const key of Object.keys(value)) collectNumberPaths(value[key], [...path, key], out);
}

function getAt(root: unknown, path: JsonPath): unknown {
  let cursor: unknown = root;
  for (const step of path) cursor = (cursor as Record<string | number, unknown>)[step];
  return cursor;
}

function setAt(root: unknown, path: JsonPath, value: unknown): void {
  if (path.length === 0) throw new Error('Cannot set the JSON root');
  let cursor: unknown = root;
  for (let index = 0; index < path.length - 1; index += 1) {
    cursor = (cursor as Record<string | number, unknown>)[path[index]!] as unknown;
  }
  (cursor as Record<string | number, unknown>)[path[path.length - 1]!] = value;
}

function deleteAt(root: unknown, container: JsonPath, key: string): void {
  const target = getAt(root, container);
  if (!isJsonRecord(target)) throw new Error('Key location does not point to an object');
  delete target[key];
}

function flipArchiveChar(text: string, index: number, variant: number): string {
  const original = text[index % text.length]!;
  const originalIndex = FLIP_ALPHABET.indexOf(original);
  let replacement = FLIP_ALPHABET[((originalIndex < 0 ? 0 : originalIndex + 1) + variant) % FLIP_ALPHABET.length]!;
  if (replacement === original) replacement = original === 'x' ? 'y' : 'x';
  return `${text.slice(0, index % text.length)}${replacement}${text.slice((index % text.length) + 1)}`;
}

function corruptArchiveText(
  operator: OperatorId,
  baseText: string,
  baseJson: JsonObject,
  keyLocations: readonly KeyLocation[],
  numberPaths: readonly JsonPath[],
  params: OperatorParams,
): string {
  switch (operator) {
    case 'truncate':
      return baseText.slice(0, params.charIndex % baseText.length);
    case 'delete-key': {
      const location = keyLocations[params.keyIndex % keyLocations.length]!;
      const copy = structuredClone(baseJson);
      deleteAt(copy, location.container, location.key);
      return JSON.stringify(copy);
    }
    case 'flip-char':
      return flipArchiveChar(baseText, params.charIndex, params.flipVariant);
    case 'number-increment': {
      const path = numberPaths[params.numberIndex % numberPaths.length]!;
      const copy = structuredClone(baseJson);
      const current = getAt(copy, path);
      if (typeof current !== 'number') throw new Error('Number path does not point to a number');
      setAt(copy, path, current + 1);
      return JSON.stringify(copy);
    }
    case 'unknown-event-type': {
      const copy = structuredClone(baseJson);
      const history = copy.objectiveHistory as { events: Record<string, unknown>[] };
      const index = params.eventIndex % history.events.length;
      history.events[index] = { ...history.events[index]!, type: 'm6_property_unknown_event_type' };
      return JSON.stringify(copy);
    }
  }
}

function createHeaderForRich(rich: M6WorldState): M6DurableHeaderV5 {
  const history = validateM6PortableHistoryV5(
    createM6PortableArchive(rich, 1_700_000_000_000, rich.events, OPTIONS).objectiveHistory,
  );
  const body: Omit<M6DurableHeaderV5, 'checksum'> = {
    worldId: rich.worldId,
    formatVersion: M6_DURABLE_FORMAT_VERSION,
    engineVersion: M6_ENGINE_VERSION,
    schemaVersion: M6_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: rich.seed,
    revision: rich.revision,
    origin: rich.origin as M6DurableHeaderV5['origin'],
    contentVersion: M6_CONTENT_PACK_VERSION,
    contentHash: rich.content.hash,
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
    currentMonthIndex: rich.clock.monthIndex,
    currentMonthEventCount: rich.currentMonthEventCount,
    currentMonthBirthCount: rich.currentMonthBirthCount,
    currentMonthCommandExecutionIds: [...rich.currentMonthCommandExecutionIds],
    currentMonthCombatEncounterCount: rich.currentMonthCombatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: {
      initialization: 0, migration: 0, inherited_pipeline: 0, economy_monthly: 0,
      contract_monthly: 0, politics_monthly: 0, public_command: 0, combat: 0,
      captivity: 0, health_monthly: 0, clan_leadership: 0, sandbox: 0,
      player_action: 0, institution_monthly: 0, village_monthly: 0,
      knowledge_monthly: 0, nation_monthly: 0, war_monthly: 0,
    },
  };
  return { ...body, checksum: m6DurableHeaderChecksum(body) };
}

async function openRawDatabase(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function snapshotStoresRaw(
  factory: IDBFactory,
  dbName: string,
  storeNames: readonly string[],
): Promise<Record<string, unknown[]>> {
  const database = await openRawDatabase(factory, dbName);
  try {
    return await new Promise<Record<string, unknown[]>>((resolve, reject) => {
      const transaction = database.transaction([...storeNames], 'readonly');
      const output: Record<string, unknown[]> = {};
      for (const storeName of storeNames) {
        const request = transaction.objectStore(storeName).getAll();
        request.onsuccess = () => { output[storeName] = request.result as unknown[]; };
        request.onerror = () => reject(request.error);
      }
      transaction.oncomplete = () => resolve(output);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function snapshotM6Raw(factory: IDBFactory, dbName: string): Promise<Record<string, unknown[]>> {
  return snapshotStoresRaw(factory, dbName, ['m6Worlds', 'm6Checkpoints', 'm6Quarantine']);
}

async function putM6Head(factory: IDBFactory, dbName: string, record: unknown): Promise<void> {
  const database = await openRawDatabase(factory, dbName);
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('m6Worlds', 'readwrite');
      transaction.objectStore('m6Worlds').put(record as never);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function deleteM6Checkpoints(factory: IDBFactory, dbName: string): Promise<void> {
  const database = await openRawDatabase(factory, dbName);
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('m6Checkpoints', 'readwrite');
      transaction.objectStore('m6Checkpoints').clear();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

function failOnNthObjectStoreWrites(
  factory: IDBFactory,
  targetStoreName: string,
  error: Error,
  failOnNth: number,
): IDBFactory {
  let writeAttempts = 0;
  const wrapTransaction = (transaction: IDBTransaction): IDBTransaction =>
    new Proxy(transaction, {
      get(target, property) {
        if (property === 'objectStore') {
          return (name: string) => {
            const store = target.objectStore(name);
            if (name !== targetStoreName) return store;
            return new Proxy(store, {
              get(storeTarget, storeProperty) {
                if (storeProperty === 'put' || storeProperty === 'add') {
                  return (...args: unknown[]) => {
                    writeAttempts += 1;
                    if (writeAttempts === failOnNth) throw error;
                    const method = Reflect.get(storeTarget, storeProperty, storeTarget) as
                      (...methodArgs: unknown[]) => unknown;
                    return method.apply(storeTarget, args);
                  };
                }
                const value = Reflect.get(storeTarget, storeProperty, storeTarget) as unknown;
                return typeof value === 'function' ? value.bind(storeTarget) : value;
              },
            });
          };
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  const wrapDatabase = (database: IDBDatabase): IDBDatabase =>
    new Proxy(database, {
      get(target, property) {
        if (property === 'transaction') {
          return (storeNames: string | string[], mode?: IDBTransactionMode) =>
            wrapTransaction(target.transaction(storeNames, mode));
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  return {
    open(name: string, version?: number) {
      const request = factory.open(name, version);
      return new Proxy(request, {
        get(target, property) {
          if (property === 'result') return wrapDatabase(target.result);
          const value = Reflect.get(target, property, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, property, value) {
          return Reflect.set(target, property, value, target);
        },
      });
    },
  } as unknown as IDBFactory;
}
