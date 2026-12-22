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
  parseM5PortableArchive,
  validateM5DurableHeaderV4,
  validateM5PortableHistoryV4,
} from '../../src/persistence/m5Archive';
import { migrateM4WorldToM5 } from '../../src/persistence/m5Migration';
import {
  createM6PortableArchive,
  parseM6PortableArchive,
  serializeM6PortableArchive,
  validateM6ArchiveState,
  validateM6DurableHeaderV5,
  validateM6PortableHistoryV5,
} from '../../src/persistence/m6Archive';
import { m6ArchiveEventSchema, type M6WorldState } from '../../src/simulation/core/m6Types';
import { openM6SaveStore } from '../../src/persistence/m6Store';
import { migrateM5WorldToM6 } from '../../src/persistence/m6Migration';
import { normalizeM2Source, parseM2PortableSource, validateM2StoredSource } from '../../src/persistence/m3Source';
import { createWorldLock } from '../../src/persistence/worldLock';
import { failObjectStoreWrites } from './m1TestStoreHelpers';

import {
  M7_DURABLE_HEADER_FORMAT_VERSION,
  M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
  computeM7MigrationId,
  computeM7SourceHistoryDigest,
  createM7PortableArchive,
  m7DurableHeaderChecksum,
  m7PortableHistoryChecksum,
  parseM7PortableArchive,
  serializeM7PortableArchive,
  validateM7ArchiveState,
  validateM7DurableHeaderV6,
  validateM7PortableHistoryV6,
  type M7DurableHeaderV6,
  type M7PortableArchive,
  type M7PortableHistoryV6,
  type M7WorldUpgradedEvent,
} from '../../src/persistence/m7Archive';
import {
  migrateM0ArchiveToM7,
  migrateM1ArchiveToM7,
  migrateM2SourceToM7,
  migrateM3PortableWorldToM7,
  migrateM4PortableWorldToM7,
  migrateM5PortableWorldToM7,
  migrateM6WorldToM7,
  type M7MigrationResult,
} from '../../src/persistence/m7Migration';
import {
  M7_INDEXEDDB_DATABASE_NAME,
  M7_INDEXEDDB_DATABASE_VERSION,
  M7_INDEXEDDB_OBJECT_STORE,
  M7MigrationConflictError,
  M7SaveConflictError,
  openM7SaveStore,
} from '../../src/persistence/m7Store';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { advanceM6Month, type M6ArchiveBudgetContext } from '../../src/simulation/core/m6Engine';
import { createM6WorldStateSchema } from '../../src/simulation/core/m6State';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { M5_OFFICE_PROVINCE_BY_ID, createM5WorldStateSchema } from '../../src/simulation/core/m5State';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { createM4Registry, m4Content } from '../../src/simulation/core/m4Content';
import { createM1Registry, createM3MapRegistry } from '../../src/simulation/core/registry';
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
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { HASH_VERSION, canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { advanceM7Month, type M7ArchiveBudgetContext } from '../../src/simulation/core/m7Engine';
import { createM7WorldStateSchema, hashM7WorldState } from '../../src/simulation/core/m7State';
import { createM7World, createInitialSupernatural } from '../../src/simulation/core/m7WorldCreation';
import {
  M7_CONTENT_PACK_VERSION,
  M7_DURABLE_FORMAT_VERSION,
  M7_ENGINE_VERSION,
  M7_EVENT_BUDGET_CLASSES,
  M7_EVENT_FORMAT_VERSION,
  M7_MAX_EVENTS,
  M7_MAX_MIGRATION_EVENTS,
  M7_PORTABLE_HISTORY_FORMAT_VERSION,
  M7_PORTABLE_OUTER_FORMAT_VERSION,
  M7_SCHEMA_VERSION,
  m7ArtifactId,
  type M7ArchiveEvent,
  type M7BudgetClass,
  type M7WorldState,
} from '../../src/simulation/core/m7Types';
import { RngStreams } from '../../src/simulation/core/rng';
import { M7_INIT_STREAMS } from '../../src/simulation/supernatural/streams';
import { derivePoliticsAuthority } from '../../src/simulation/politics/authority';

type ArchiveJson = {
  format: string;
  formatVersion: number;
  engineVersion: string;
  contentManifestHash: string;
  checksum: string;
  exportedAtEpochMs: number;
  state: M7WorldState;
  objectiveHistory: M7PortableHistoryV6;
};

const REGISTRY = createM7ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM7WorldStateSchema(PACK);
const M6_REGISTRY = createM6ContentRegistry();
const M6_SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const M5_REGISTRY = createM5ContentRegistry();
const M4_REGISTRY = createM4Registry();
const OPTIONS = { content: PACK };
const M5_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M6_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

function fixtureText(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof ArchiveError ? error.code : `NON_ARCHIVE:${String(error)}`;
  }
  return 'NO_ERROR';
}

function assertM7Valid(state: M7WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function permissionsOf(state: M7WorldState, characterId: string): readonly string[] {
  return derivePoliticsAuthority({
    politics: state.politics,
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    })),
    characterId: characterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
    monthIndex: state.clock.monthIndex,
  }).permissions;
}

function spenderFor(state: M7WorldState, settlementId: string): string {
  for (const character of state.characters) {
    if (character.status !== 'living') continue;
    if (permissionsOf(state, character.characterId).includes(`account.spend:${settlementId}`)) {
      return character.characterId;
    }
  }
  throw new Error(`no spender for ${settlementId}`);
}

function contractFactsFor(state: M7WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function nextM7Archive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function advanceM7Once(state: M7WorldState): M7WorldState {
  const outcome = advanceM7Month({
    state,
    archive: nextM7Archive(state),
    interruptionPolicy: 'none',
  });
  if (outcome.result.status !== 'applied') {
    throw new Error(`M7 month did not apply: ${JSON.stringify(outcome.result)}`);
  }
  assertM7Valid(outcome.state);
  return outcome.state;
}

function nextM6Archive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>,
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function advanceM6Once(state: M6WorldState): M6WorldState {
  const outcome = advanceM6Month({ state, archive: nextM6Archive(state), interruptionPolicy: 'none' });
  if (outcome.result.status !== 'applied') {
    throw new Error(`M6 month did not apply: ${JSON.stringify(outcome.result)}`);
  }
  return outcome.state;
}

function openRuinInStage(state: M7WorldState, ruinId: string): void {
  state.supernatural.ruins = state.supernatural.ruins.map((ruin) => ruin.ruinId === ruinId
    ? { ...ruin, status: 'open' as const, wardBroken: true }
    : ruin);
  state.supernatural.realms = state.supernatural.realms.map((realm) => realm.gateRuinId === ruinId
    ? { ...realm, status: 'open' as const }
    : realm);
}

function moveInitialArtifactToCharacter(state: M7WorldState, artifactId: string, characterId: string): void {
  const artifact = state.supernatural.artifacts.find((candidate) => candidate.artifactId === artifactId);
  if (!artifact) throw new Error(`missing artifact ${artifactId}`);
  const fromRef = artifact.holder;
  artifact.holder = { kind: 'character', id: characterId };
  artifact.provenance = [...artifact.provenance, {
    monthIndex: state.clock.monthIndex,
    eventId: formatSequenceId('evt', state.eventSequence + 1) as never,
    kind: 'gifted',
    fromRef,
    toRef: { kind: 'character', id: characterId },
  }];
  if (fromRef.kind === 'ruin' && fromRef.id !== null) {
    state.supernatural.ruins = state.supernatural.ruins.map((ruin) => ruin.ruinId === fromRef.id
      ? { ...ruin, heldArtifactId: null }
      : ruin);
  }
}

function buildRichM7World(seed: string): M7WorldState {
  const state = createM7World({ seed, registry: REGISTRY });
  state.sandbox = { settingsVersion: 1, lifespanScaleBp: 2_500 };
  const partner = spenderFor(state, 'shinobi-m3:settlement-s1');
  const recipient = state.characters.find((character) =>
    character.status === 'living' && character.characterId !== partner)!.characterId;
  const artifact = state.supernatural.artifacts[0]!;
  moveInitialArtifactToCharacter(state, artifact.artifactId, recipient);
  const patronRuin = state.supernatural.ruins[0]!;
  openRuinInStage(state, patronRuin.ruinId);
  const pactId = formatSequenceId('pact', state.supernatural.nextPactSerial);
  state.supernatural.pacts = [{
    pactId,
    kind: 'spirit_covenant',
    patronRef: { kind: 'ruin', id: patronRuin.ruinId },
    partnerCharacterId: partner,
    settlementId: 'shinobi-m3:settlement-s1',
    titheResourceId: 'materials',
    titheAmount: 2,
    startedMonthIndex: state.clock.monthIndex,
    termMonths: 12,
    breachCount: 0,
    trigger: 'player',
  }];
  state.supernatural.nextPactSerial += 1;
  state.supernatural.awakened = [{
    breakthroughId: formatSequenceId('breakthrough', state.supernatural.nextBreakthroughSerial),
    characterId: recipient,
    pathId: PACK.breakthroughPaths[0]!.pathId,
    tier: 1,
    achievedMonthIndex: state.clock.monthIndex,
    wearMonths: 0,
    status: 'active',
    endedMonthIndex: null,
    endReason: null,
  }];
  state.supernatural.nextBreakthroughSerial += 1;
  assertM7Valid(state);
  return state;
}

function stageVisitor(state: M7WorldState, characterId: string): M7WorldState {
  const next = structuredClone(state);
  const realm = next.supernatural.realms[0]!;
  openRuinInStage(next, realm.gateRuinId);
  const target = next.supernatural.realms.find((entry) => entry.realmId === realm.realmId)!;
  target.visitorCharacterId = characterId;
  target.enteredMonthIndex = next.clock.monthIndex;
  target.monthsInside = 4;
  target.trapMonths = 1;
  target.trialPasses = 2;
  target.fails = 1;
  const character = next.characters.find((entry) => entry.characterId === characterId)!;
  character.locationId = realm.realmLocationId;
  assertM7Valid(next);
  return next;
}

function visitorCandidate(state: M7WorldState): string {
  const candidate = state.characters.find((character) =>
    character.status === 'living'
    && character.activeActivityId === null
    && !state.contracts.some((contract) => contract.status === 'accepted'
      && contract.recipientCharacterId === character.characterId)
    && state.supernatural.realms.every((realm) => realm.realmLocationId !== character.locationId));
  if (!candidate) throw new Error('no realm visitor candidate');
  return candidate.characterId;
}

function buildVisitorM7World(seed: string): M7WorldState {
  const state = createM7World({ seed, registry: REGISTRY });
  return stageVisitor(state, visitorCandidate(state));
}

function withRevision(state: M7WorldState, revision: number): M7WorldState {
  const next = structuredClone(state);
  next.revision = revision;
  return next;
}

function sealArchive(archive: ArchiveJson, mutate: (state: M7WorldState) => void): string {
  const copy = structuredClone(archive);
  mutate(copy.state);
  copy.checksum = hashCanonical(copy.state);
  return JSON.stringify(copy);
}

function sealedHistory(
  history: M7PortableHistoryV6,
  mutate: (events: M7ArchiveEvent[]) => void,
): M7PortableHistoryV6 {
  const copy = structuredClone(history) as unknown as Record<string, unknown>;
  const events = copy.events as M7ArchiveEvent[];
  mutate(events);
  delete copy.checksum;
  copy.checksum = m7PortableHistoryChecksum(
    copy as unknown as Parameters<typeof m7PortableHistoryChecksum>[0],
  );
  return copy as unknown as M7PortableHistoryV6;
}

function buildEscalationViolation(state: M7WorldState, withAwakened: boolean): M7WorldState {
  const next = structuredClone(state);
  const partner = spenderFor(next, 'shinobi-m3:settlement-s1');
  const patronRuin = next.supernatural.ruins[0]!;
  openRuinInStage(next, patronRuin.ruinId);
  const band600Blueprints = [
    'shinobi-m7:artifact-blade-of-first-clan',
    'shinobi-m7:artifact-spirit-lantern',
    'shinobi-m7:artifact-mirror-shard',
  ] as const;
  let sequence = next.eventSequence;
  for (const blueprintId of band600Blueprints) {
    sequence += 1;
    const blueprint = PACK.artifactBlueprint(blueprintId);
    next.supernatural.artifacts = [...next.supernatural.artifacts, {
      artifactId: m7ArtifactId(blueprintId),
      blueprintId,
      status: 'intact' as const,
      holder: { kind: 'character' as const, id: partner },
      provenance: [{
        monthIndex: next.clock.monthIndex,
        eventId: formatSequenceId('evt', sequence) as never,
        kind: 'recorded' as const,
        fromRef: { kind: 'none' as const, id: null },
        toRef: { kind: 'character' as const, id: partner },
      }],
    }];
    next.supernatural.ruins = next.supernatural.ruins.map((ruin) =>
      ruin.remainingRelicBlueprintId === blueprintId ? { ...ruin, remainingRelicBlueprintId: null } : ruin);
    void blueprint;
  }
  next.supernatural.artifacts = [...next.supernatural.artifacts]
    .sort((left, right) => compareStableIds(left.artifactId, right.artifactId));
  const pacts: M7WorldState['supernatural']['pacts'] = [1, 2].map((serial) => ({
    pactId: formatSequenceId('pact', serial),
    kind: 'spirit_covenant' as const,
    patronRef: { kind: 'ruin' as const, id: patronRuin.ruinId },
    partnerCharacterId: partner,
    settlementId: 'shinobi-m3:settlement-s1',
    titheResourceId: 'materials' as const,
    titheAmount: 2,
    startedMonthIndex: next.clock.monthIndex,
    termMonths: 12,
    breachCount: 0,
    trigger: 'player' as const,
  }));
  next.supernatural.pacts = pacts;
  next.supernatural.nextPactSerial = 3;
  if (withAwakened) {
    next.supernatural.awakened = [{
      breakthroughId: formatSequenceId('breakthrough', next.supernatural.nextBreakthroughSerial),
      characterId: partner,
      pathId: PACK.breakthroughPaths[0]!.pathId,
      tier: 1,
      achievedMonthIndex: next.clock.monthIndex,
      wearMonths: 0,
      status: 'active',
      endedMonthIndex: null,
      endReason: null,
    }];
    next.supernatural.nextBreakthroughSerial += 1;
  }
  return next;
}

function tamperTwoAchievements(state: M7WorldState): void {
  const month = state.clock.monthIndex;
  const candidateIndices = state.events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event.monthIndex === month
      && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M7_EVENT_FORMAT_VERSION
      && typeof (event as { readonly commandExecutionId?: unknown }).commandExecutionId === 'string'
      && event.type !== 'character_born'
      && event.type !== 'combat_encounter_started');
  expect(candidateIndices.length).toBeGreaterThanOrEqual(2);
  const chosen = candidateIndices.slice(-2);
  const living = state.characters.find((character) => character.status === 'living')!;
  chosen.forEach(({ event, index }, offset) => {
    const breakthroughId = formatSequenceId('breakthrough', offset + 1);
    state.events[index] = {
      eventFormatVersion: M7_EVENT_FORMAT_VERSION,
      id: event.id,
      monthIndex: event.monthIndex,
      sequence: event.sequence,
      participants: [
        { kind: 'breakthrough', id: breakthroughId },
        { kind: 'character', id: living.characterId },
      ],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'breakthrough_monthly',
      commandExecutionId: (event as { readonly commandExecutionId: string }).commandExecutionId,
      type: 'breakthrough_achieved',
      payload: {
        breakthroughId,
        characterId: living.characterId,
        pathId: PACK.breakthroughPaths[0]!.pathId,
        achievedMonthIndex: month,
      },
    } as never;
  });
  state.supernatural.nextBreakthroughSerial = 3;
}

function createHeaderForRich(rich: M7WorldState, history: M7PortableHistoryV6): M7DurableHeaderV6 {
  const zeroCounts = Object.fromEntries(
    M7_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M7BudgetClass, number>;
  const body: Omit<M7DurableHeaderV6, 'checksum'> = {
    worldId: rich.worldId,
    formatVersion: M7_DURABLE_FORMAT_VERSION,
    engineVersion: M7_ENGINE_VERSION,
    schemaVersion: M7_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: rich.seed,
    revision: rich.revision,
    origin: rich.origin as M7DurableHeaderV6['origin'],
    contentVersion: M7_CONTENT_PACK_VERSION,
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
    currentMonthBudgetCounts: zeroCounts,
  };
  return { ...body, checksum: m7DurableHeaderChecksum(body) };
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
  const archive: Record<string, unknown> = { ...raw, contentManifestHash: content.hash, state };
  archive.checksum = hashCanonical(state);
  return archive;
}

function assertM7MigrationInvariants(
  migration: M7MigrationResult,
  sourceWorldId: string | null,
  sourceEvents?: readonly unknown[],
): void {
  const parsedState = SCHEMA.parse(migration.state);
  const header = validateM7DurableHeaderV6(migration.header);
  const history = validateM7PortableHistoryV6(migration.history, { header });
  const validated = validateM7ArchiveState(parsedState, history, OPTIONS, header);
  expect(validated.worldId).toBe(migration.state.worldId);
  expect(header.formatVersion).toBe(M7_DURABLE_HEADER_FORMAT_VERSION);
  expect(header.formatVersion).toBe(M7_DURABLE_FORMAT_VERSION);
  expect(history.formatVersion).toBe(M7_PORTABLE_HISTORY_INNER_FORMAT_VERSION);
  expect(history.formatVersion).toBe(M7_PORTABLE_HISTORY_FORMAT_VERSION);
  expect(migration.sourceWorldId).toBe(migration.history.sourceWorldId);
  if (sourceWorldId !== null) expect(migration.sourceWorldId).toBe(sourceWorldId);
  expect(migration.state.schemaVersion).toBe(M7_SCHEMA_VERSION);
  expect(migration.state.engineVersion).toBe(M7_ENGINE_VERSION);
  expect(migration.state.worldId).not.toBe(sourceWorldId);
  expect(migration.state.origin).toBe(`migrated:${migration.migrationId}`);
  expect(header.origin).toBe(migration.state.origin);

  const markers = history.events.filter((event) =>
    event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M7_EVENT_FORMAT_VERSION);
  expect(markers).toHaveLength(1);
  const marker = markers[0] as unknown as M7WorldUpgradedEvent;
  expect(marker.sequence).toBe(migration.state.worldUpgradedSequence);
  expect(marker.id).toBe(migration.marker.id);
  expect(marker.payload.sourceEngineVersion).toBe('0.8.0');
  expect(marker.payload.sourceSchemaVersion).toBe(8);
  expect(marker.payload.sourceWorldId).toBe(migration.sourceWorldId);
  expect(marker.payload.targetEngineVersion).toBe(M7_ENGINE_VERSION);
  expect(marker.payload.targetSchemaVersion).toBe(M7_SCHEMA_VERSION);
  expect(marker.payload.targetOrigin).toBe(migration.state.origin);
  expect(marker.payload.sourceHistoryDigest).toBe(migration.sourceHistoryDigest);
  expect(marker.payload.migrationId).toBe(migration.migrationId);
  expect(migration.marker.payload).toEqual(marker.payload);

  for (const event of history.events) {
    const format = (event as { readonly eventFormatVersion?: number }).eventFormatVersion;
    if (event.sequence < marker.sequence) expect(format).not.toBe(M7_EVENT_FORMAT_VERSION);
    else expect(format).toBe(M7_EVENT_FORMAT_VERSION);
  }
  const migratedEvents = history.events.slice(history.events.length - 13);
  expect(migratedEvents[0]).toEqual(marker);
  expect(migratedEvents.slice(1).map((event) => event.type)).toEqual([
    'ruin_discovered', 'ruin_discovered', 'ruin_discovered', 'ruin_discovered',
    'creature_sighted', 'creature_sighted', 'creature_sighted', 'creature_sighted',
    'artifact_recorded', 'artifact_recorded', 'artifact_recorded', 'artifact_recorded',
  ]);
  const migrationClassEvents = history.events.filter((event) =>
    (event as { readonly budgetClass?: M7BudgetClass }).budgetClass === 'migration');
  expect(migrationClassEvents.length).toBeLessThanOrEqual(M7_MAX_MIGRATION_EVENTS);
  expect(M7_MAX_MIGRATION_EVENTS).toBe(55);
  expect(migration.state.eventSequence).toBe(history.headSequence);
  expect(migration.state.events).toEqual(history.events.slice(-M7_MAX_EVENTS));
  expect(migration.state.events.length).toBeLessThanOrEqual(M7_MAX_EVENTS);
  if (sourceEvents !== undefined) {
    expect(history.events.slice(0, sourceEvents.length)).toEqual(sourceEvents);
    expect(hashCanonical(history.events.slice(0, sourceEvents.length))).toBe(hashCanonical(sourceEvents));
  }
  const sourcePrefixLength = history.worldUpgradedSequence - history.archiveFloorSequence;
  if (sourceWorldId !== null && sourceEvents !== undefined) {
    expect(sourcePrefixLength).toBe(sourceEvents.length);
  }
  expect(computeM7SourceHistoryDigest(
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    history.events.slice(0, sourcePrefixLength),
  )).toBe(migration.sourceHistoryDigest);
  expect(computeM7MigrationId(
    migration.sourceWorldId,
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    migration.sourceHistoryDigest,
    migration.state.content.hash,
  )).toBe(migration.migrationId);
}

interface FixtureData {
  readonly fresh: M7WorldState;
  readonly rich: M7WorldState;
  readonly richArchive: M7PortableArchive;
  readonly richText: string;
  readonly advanced: M7WorldState;
  readonly visitor: M7WorldState;
  readonly m6Source: M6WorldState;
  readonly m6SourceAdvanced: M6WorldState;
  readonly m6ArchiveText: string;
  readonly m6ArchiveTextAdvanced: string;
  readonly m6First: M7MigrationResult;
}

let data: FixtureData;

beforeAll(() => {
  const fresh = createM7World({ seed: 'm7-archive-fresh', registry: REGISTRY });
  const rich = buildRichM7World('m7-archive-rich');
  const richArchive = createM7PortableArchive(rich, 1_700_000_000_000, rich.events, OPTIONS);
  const richText = serializeM7PortableArchive(richArchive);
  const advanced = advanceM7Once(fresh);
  const visitor = buildVisitorM7World('m7-archive-visitor');
  const m6Source = createM6World({ seed: 'm7-migration-source', registry: M6_REGISTRY });
  const m6SourceAdvanced = advanceM6Once(m6Source);
  const m6ArchiveText = serializeM6PortableArchive(createM6PortableArchive(
    m6Source, 1_700_000_000_000, m6Source.events, M6_OPTIONS,
  ));
  const m6ArchiveTextAdvanced = serializeM6PortableArchive(createM6PortableArchive(
    m6SourceAdvanced, 1_700_000_100_000, m6SourceAdvanced.events, M6_OPTIONS,
  ));
  const m6First = migrateM6WorldToM7(m6Source, m6Source.events, { registry: REGISTRY });
  data = {
    fresh,
    rich,
    richArchive,
    richText,
    advanced,
    visitor,
    m6Source,
    m6SourceAdvanced,
    m6ArchiveText,
    m6ArchiveTextAdvanced,
    m6First,
  };
});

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

async function snapshotM7Raw(factory: IDBFactory, dbName: string): Promise<Record<string, unknown[]>> {
  return snapshotStoresRaw(factory, dbName, ['m7Worlds', 'm7Checkpoints', 'm7Quarantine']);
}

async function putM7Head(factory: IDBFactory, dbName: string, record: unknown): Promise<void> {
  const database = await openRawDatabase(factory, dbName);
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('m7Worlds', 'readwrite');
      transaction.objectStore('m7Worlds').put(record as never);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function deleteM7Checkpoints(factory: IDBFactory, dbName: string): Promise<void> {
  const database = await openRawDatabase(factory, dbName);
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('m7Checkpoints', 'readwrite');
      transaction.objectStore('m7Checkpoints').clear();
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

function createM2SourceForChain(): ReturnType<typeof normalizeM2Source> {
  const state = createWorld({ seed: 'm7-chain-m2', registry: createM1Registry() });
  return normalizeM2Source(state, state.events);
}

describe('M7 archive round-trip and 8 MiB boundary (M7-P-01, M7-P-04, M7-P-06, M7-P-10, M7-P-11)', () => {
  it('[M7-P-01] keeps month, revision, supernatural fields, civics, sandbox and canonical hash across export/import', () => {
    const { rich, richText } = data;
    expect(rich.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 2_500 });
    expect(rich.supernatural.pacts).toHaveLength(1);
    expect(rich.supernatural.awakened).toHaveLength(1);
    expect(rich.supernatural.artifacts.some((artifact) =>
      artifact.holder.kind === 'character' && artifact.provenance.length >= 2)).toBe(true);
    const parsed = parseM7PortableArchive(richText, OPTIONS);
    expect(parsed.state).toEqual(rich);
    expect(hashM7WorldState(parsed.state)).toBe(hashM7WorldState(rich));
    expect(hashCanonical(parsed.state)).toBe(hashCanonical(rich));
    expect(parsed.state.clock.monthIndex).toBe(rich.clock.monthIndex);
    expect(parsed.state.revision).toBe(rich.revision);
    expect(parsed.state.supernatural).toEqual(rich.supernatural);
    expect(parsed.state.civics).toEqual(rich.civics);
    expect(parsed.state.sandbox).toEqual(rich.sandbox);
    expect(parsed.objectiveEvents).toEqual(rich.events);
    const sequences = parsed.objectiveEvents.map((event) => event.sequence);
    expect(sequences).toEqual(rich.events.map((event) => event.sequence));
    expect(new Set(sequences).size).toBe(sequences.length);
    expect(parsed.objectiveEvents.map((event) => event.id)).toEqual(rich.events.map((event) => event.id));
    expect(parsed.history.checksum).toBe(validateM7PortableHistoryV6(parsed.history).checksum);
    expect(parsed.objectiveEvents).toHaveLength(rich.eventSequence - rich.archiveFloorSequence + 1);
    expect(M7_PORTABLE_OUTER_FORMAT_VERSION).toBe(1);
    expect(parsed.history.formatVersion).toBe(M7_PORTABLE_HISTORY_FORMAT_VERSION);
  });

  it('[M7-P-04/M7-P-11] accepts exactly 8,388,608 UTF-8 export bytes and rejects 8,388,609 with EXPORT_TOO_LARGE without compression, partial output or source mutation', () => {
    expect(MAX_ARCHIVE_BYTES).toBe(8_388_608);
    const source = {
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      hashAlgorithm: HASH_VERSION,
      engineVersion: M7_ENGINE_VERSION,
      contentManifestHash: `sha256:${'a'.repeat(64)}`,
      checksum: `sha256:${'b'.repeat(64)}`,
      exportedAtEpochMs: 0,
      state: {},
      objectiveHistory: {},
      padding: '',
    } as unknown as M7PortableArchive;
    const baseBytes = new TextEncoder().encode(JSON.stringify(source)).byteLength;
    const exact = { ...source, padding: 'x'.repeat(MAX_ARCHIVE_BYTES - baseBytes) } as unknown as M7PortableArchive;
    const exactText = serializeM7PortableArchive(exact);
    expect(new TextEncoder().encode(exactText).byteLength).toBe(8_388_608);
    expect(exactText).toBe(JSON.stringify(exact));
    expect((JSON.parse(exactText) as { padding: string }).padding.length).toBe(MAX_ARCHIVE_BYTES - baseBytes);
    expect(exactText.startsWith('{"format":"shinobi-chronicles-save"')).toBe(true);

    const over = { ...exact, padding: `${(exact as unknown as { padding: string }).padding}x` } as unknown as M7PortableArchive;
    const overBefore = canonicalJson(over);
    let partial: string | undefined;
    let caught: unknown;
    try {
      partial = serializeM7PortableArchive(over);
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
    expect(codeOf(() => parseM7PortableArchive('x'.repeat(MAX_ARCHIVE_BYTES + 1), OPTIONS)))
      .toBe('IMPORT_TOO_LARGE');
    expect(codeOf(() => parseM7PortableArchive('x'.repeat(MAX_ARCHIVE_BYTES), OPTIONS)))
      .toBe('IMPORT_INVALID_JSON');
  });

  it('[M7-P-10] keeps M5 sandbox lifespanScaleBp across M7 archive round-trips and defaults', () => {
    const parsedRich = parseM7PortableArchive(data.richText, OPTIONS);
    expect(parsedRich.state.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 2_500 });
    const defaultText = serializeM7PortableArchive(createM7PortableArchive(
      data.fresh, 1_700_000_000_000, data.fresh.events, OPTIONS,
    ));
    expect(parseM7PortableArchive(defaultText, OPTIONS).state.sandbox)
      .toEqual({ settingsVersion: 1, lifespanScaleBp: 10_000 });
  });

  it('[M7-P-01] property: archive round-trips preserve canonical hash and supernatural slice across generated seeds', { timeout: 120_000 }, async () => {
    const samples: string[] = [];
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^m7-rt-[a-z0-9]{1,6}$/), async (seed) => {
        samples.push(seed);
        const state = createM7World({ seed, registry: REGISTRY });
        const archive = createM7PortableArchive(state, 1_700_000_000_000, state.events, OPTIONS);
        const parsed = parseM7PortableArchive(serializeM7PortableArchive(archive), OPTIONS);
        expect(hashM7WorldState(parsed.state)).toBe(hashM7WorldState(state));
        expect(hashCanonical(parsed.state)).toBe(hashCanonical(state));
        expect(parsed.state.supernatural).toEqual(state.supernatural);
        expect(parsed.state.civics).toEqual(state.civics);
        expect(parsed.state.sandbox).toEqual(state.sandbox);
        expect(parsed.objectiveEvents).toEqual(state.events);
      }),
      { seed: 20261219, numRuns: 3 },
    );
    expect(samples).toHaveLength(3);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });
});

describe('M7 corruption import (M7-P-03)', () => {
  it('[M7-P-03] rejects checksum, truncation, version, illegal references and conservation failures without resetting state', () => {
    const { richText } = data;
    const archive = JSON.parse(richText) as ArchiveJson;

    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({ ...archive, checksum: `sha256:${'0'.repeat(64)}` }), OPTIONS)))
      .toBe('IMPORT_CHECKSUM_MISMATCH');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({
      ...archive,
      objectiveHistory: { ...archive.objectiveHistory, checksum: `sha256:${'0'.repeat(64)}` },
    }), OPTIONS))).toBe('IMPORT_CHECKSUM_MISMATCH');
    expect(codeOf(() => parseM7PortableArchive(richText.slice(0, Math.floor(richText.length / 2)), OPTIONS)))
      .toBe('IMPORT_INVALID_JSON');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({ ...archive, engineVersion: '0.8.0' }), OPTIONS)))
      .toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({
      ...archive, state: { ...archive.state, schemaVersion: 8 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({
      ...archive, objectiveHistory: { ...archive.objectiveHistory, formatVersion: 5 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({ ...archive, formatVersion: 2 }), OPTIONS)))
      .toBe('IMPORT_INVALID_FORMAT');

    const sealed = (mutate: (state: M7WorldState) => void, label: string, pattern: RegExp): void => {
      const text = sealArchive(archive, mutate);
      let caught: unknown;
      try {
        parseM7PortableArchive(text, OPTIONS);
      } catch (error) {
        caught = error;
      }
      expect(caught, `${label}: expected ArchiveError`).toBeInstanceOf(ArchiveError);
      const error = caught as ArchiveError;
      expect(error.code, `${label}: ${error.message}`).toBe('IMPORT_INVALID_STATE');
      expect(error.message, label).toMatch(pattern);
    };

    sealed((state) => {
      state.supernatural.creatures[0]!.obligations.push({
        pactId: 'pact_missing',
        kind: 'tithe_watch',
        dueMonthIndex: null,
      });
    }, 'illegal pact reference', /pact|obligation|\[I-08\]|\[I-16\]/i);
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
    sealed((state) => {
      state.supernatural.artifacts[0]!.provenance[0]!.toRef = { kind: 'none', id: null };
    }, 'provenance broken chain', /\[I-04\]|holder must equal/i);
    sealed((state) => {
      state.supernatural.pacts[0]!.titheResourceId = 'shinobi-m3:resource-currency' as never;
    }, 'pact currency tithe', /tithe|Invalid option|invalid/i);
    sealed((state) => {
      state.supernatural.artifacts = [...state.supernatural.artifacts, structuredClone(state.supernatural.artifacts[0]!)]
        .sort((left, right) => compareStableIds(left.artifactId, right.artifactId));
    }, 'duplicate artifact blueprint instance', /blueprint|sorted|unique|\[I-02\]/i);
  });

  it('[M7-P-03] rejects double realm visitors, same-month double achievements and escalation above 2,800/2,200', () => {
    const archive = data.richArchive as unknown as ArchiveJson;
    const rejectMessage = (state: M7WorldState, pattern: RegExp): void => {
      const text = sealArchive(archive, (copy) => { Object.assign(copy, state); });
      let caught: unknown;
      try {
        parseM7PortableArchive(text, OPTIONS);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ArchiveError);
      expect((caught as ArchiveError).code).toBe('IMPORT_INVALID_STATE');
      expect((caught as ArchiveError).message).toMatch(pattern);
    };

    const doubleVisitor = structuredClone(data.fresh);
    const realmA = doubleVisitor.supernatural.realms[0]!;
    const realmB = doubleVisitor.supernatural.realms[1]!;
    openRuinInStage(doubleVisitor, realmA.gateRuinId);
    openRuinInStage(doubleVisitor, realmB.gateRuinId);
    const visitors = doubleVisitor.characters.filter((character) =>
      character.status === 'living' && character.activeActivityId === null).slice(0, 2);
    expect(visitors).toHaveLength(2);
    const [visitorA, visitorB] = visitors;
    for (const [realm, visitor] of [[realmA, visitorA!], [realmB, visitorB!]] as const) {
      const target = doubleVisitor.supernatural.realms.find((entry) => entry.realmId === realm.realmId)!;
      target.visitorCharacterId = visitor.characterId;
      target.enteredMonthIndex = doubleVisitor.clock.monthIndex;
      doubleVisitor.characters.find((entry) => entry.characterId === visitor.characterId)!.locationId = realm.realmLocationId;
    }
    rejectMessage(doubleVisitor, /At most one realm|\[I-07\]/i);

    const doubleAchievement = structuredClone(data.advanced);
    tamperTwoAchievements(doubleAchievement);
    rejectMessage(doubleAchievement, /At most one breakthrough_achieved|\[I-10\]/i);

    const nonAwakenedOver = buildEscalationViolation(data.fresh, false);
    rejectMessage(nonAwakenedOver, /\[I-11\]|exceeds 2200/i);

    const awakenedOver = buildEscalationViolation(data.fresh, true);
    rejectMessage(awakenedOver, /\[I-11\]|exceeds 2800/i);
  });

  it('[M7-P-03] rejects a second artifact_recorded for an existing blueprint and same-month double achievements in full history', () => {
    const history = data.richArchive.objectiveHistory as unknown as M7PortableHistoryV6;
    const recordedIndices = history.events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => event.type === 'artifact_recorded'
        && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M7_EVENT_FORMAT_VERSION)
      .map(({ index }) => index);
    expect(recordedIndices.length).toBeGreaterThanOrEqual(2);
    const duplicateRecorded = sealedHistory(history, (events) => {
      const first = events[recordedIndices[0]!]!;
      const secondIndex = recordedIndices[1]!;
      events[secondIndex] = {
        ...first,
        sequence: events[secondIndex]!.sequence,
        id: events[secondIndex]!.id,
        monthIndex: events[secondIndex]!.monthIndex,
      } as M7ArchiveEvent;
    });
    expect(codeOf(() => validateM7PortableHistoryV6(duplicateRecorded))).toBe('IMPORT_INVALID_STATE');
    let duplicateError: unknown;
    try {
      validateM7PortableHistoryV6(duplicateRecorded);
    } catch (error) {
      duplicateError = error;
    }
    expect(duplicateError).toBeInstanceOf(ArchiveError);
    expect((duplicateError as ArchiveError).message).toMatch(/artifact_recorded|artifact.*more than once|blueprint/i);
  });

  it('[M7-P-03] leaves stored worlds byte-identical when each corruption class is rejected', async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-store-corrupt';
    const existing = data.fresh;
    const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 75 });
    await store.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
    const before = await snapshotM7Raw(factory, dbName);

    const parsed = data.richArchive as unknown as ArchiveJson;
    const corruptChecksum = JSON.stringify({ ...parsed, checksum: `sha256:${'0'.repeat(64)}` });
    const truncated = data.richText.slice(0, 50);
    const wrongVersion = JSON.stringify({ ...parsed, engineVersion: '0.8.0' });
    const badBlueprint = structuredClone(parsed);
    badBlueprint.state.supernatural.ruins[0]!.blueprintId = 'shinobi-m7:ruin-unknown' as never;
    badBlueprint.checksum = hashCanonical(badBlueprint.state);
    const corruptInputs = [
      corruptChecksum,
      truncated,
      wrongVersion,
      JSON.stringify(badBlueprint),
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

    const loaded = await store.loadM7(existing.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(existing));
    expect(await snapshotM7Raw(factory, dbName)).toEqual(before);
    expect(await store.loadM7(data.rich.worldId, REGISTRY)).toEqual({ status: 'empty' });
    store.close();
  });
});

describe('M7 version rejection matrix (M7-P-08)', () => {
  it('[M7-P-08] frozen M0-M6 readers and validators reject M7 state, events, header and portable archives', () => {
    const { rich, richText } = data;
    const richArchive = data.richArchive as unknown as ArchiveJson;
    const v7Event = rich.events.find((event) =>
      (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M7_EVENT_FORMAT_VERSION)!;
    expect(v7Event).toBeDefined();
    const m7Header = validateM7DurableHeaderV6(createHeaderForRich(rich, richArchive.objectiveHistory));
    expect(m7Header.worldId).toBe(rich.worldId);
    expect(() => validateM7DurableHeaderV6({ ...m7Header, checksum: `sha256:${'0'.repeat(64)}` }))
      .toThrow(/checksum/i);

    expect(() => validateM0Archive(rich)).toThrow();
    expect(() => validateM1Archive(rich)).toThrow();

    expect(worldStateSchema.safeParse(rich).success).toBe(false);
    expect(worldEventSchema.safeParse(v7Event).success).toBe(false);
    expect(() => parsePortableArchive(richText)).toThrow(ArchiveError);
    expect(() => parseM2PortableSource(richText)).toThrow(ArchiveError);
    expect(() => validateM2StoredSource(
      { worldId: rich.worldId, revision: rich.revision, savedAtEpochMs: 0, archive: data.richArchive },
      rich.worldId,
      m7Header as never,
      [],
    )).toThrow(ArchiveError);

    expect(m3WorldStateSchema.safeParse(rich).success).toBe(false);
    expect(m3ArchiveEventSchema.safeParse(v7Event).success).toBe(false);
    expect(() => parseM3PortableArchive(richText, createM3MapRegistry())).toThrow(ArchiveError);

    expect(createM4WorldStateSchema(frozenM4OfficeProvinces()).safeParse(rich).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(v7Event).success).toBe(false);
    expect(() => validateM4DurableHeaderV3(m7Header)).toThrow(ArchiveError);
    expect(() => validateM4PortableHistoryV3(richArchive.objectiveHistory)).toThrow(ArchiveError);
    expect(() => parseM4PortableArchive(richText, { officeProvinceById: frozenM4OfficeProvinces() }))
      .toThrow(ArchiveError);

    expect(createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(rich).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse(v7Event).success).toBe(false);
    expect(() => validateM5DurableHeaderV4(m7Header)).toThrow(ArchiveError);
    expect(() => validateM5PortableHistoryV4(richArchive.objectiveHistory)).toThrow(ArchiveError);
    expect(() => parseM5PortableArchive(richText, M5_OPTIONS)).toThrow(ArchiveError);
    expect(() => migrateM4WorldToM5(
      rich as unknown as Parameters<typeof migrateM4WorldToM5>[0],
      rich.events as unknown as Parameters<typeof migrateM4WorldToM5>[1],
      { registry: M5_REGISTRY },
    )).toThrow(ArchiveError);

    expect(M6_SCHEMA.safeParse(rich).success).toBe(false);
    expect(m6ArchiveEventSchema.safeParse(v7Event).success).toBe(false);
    expect(() => validateM6DurableHeaderV5(m7Header)).toThrow(ArchiveError);
    expect(() => validateM6PortableHistoryV5(richArchive.objectiveHistory)).toThrow(ArchiveError);
    expect(() => parseM6PortableArchive(richText, M6_OPTIONS)).toThrow(ArchiveError);
    expect(() => validateM6ArchiveState(rich, data.richArchive.objectiveHistory as never, M6_OPTIONS, m7Header as never))
      .toThrow(ArchiveError);
    expect(() => migrateM5WorldToM6(
      data.fresh as unknown as Parameters<typeof migrateM5WorldToM6>[0],
      data.fresh.events as unknown as Parameters<typeof migrateM5WorldToM6>[1],
      { registry: M6_REGISTRY },
    )).toThrow(ArchiveError);
  });

  it('[M7-P-08] M7 readers reject schema <=8, lower versions, higher formats and missing or extra v7 markers', () => {
    expect(codeOf(() => parseM7PortableArchive(data.m6ArchiveText, OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(SCHEMA.safeParse(data.m6Source).success).toBe(false);
    const archive = data.richArchive as unknown as ArchiveJson;
    const richText = data.richText;

    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({
      ...archive, state: { ...archive.state, schemaVersion: 8 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({
      ...archive, state: { ...archive.state, schemaVersion: 7 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({
      ...archive, state: { ...archive.state, schemaVersion: 10 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({ ...archive, engineVersion: '0.8.0' }), OPTIONS)))
      .toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({
      ...archive, objectiveHistory: { ...archive.objectiveHistory, formatVersion: 5 },
    }), OPTIONS))).toBe('IMPORT_INCOMPATIBLE');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({
      ...archive, objectiveHistory: { ...archive.objectiveHistory, formatVersion: 7 },
    }), OPTIONS))).toBe('IMPORT_INVALID_FORMAT');
    expect(codeOf(() => parseM7PortableArchive(JSON.stringify({ ...archive, formatVersion: 2 }), OPTIONS)))
      .toBe('IMPORT_INVALID_FORMAT');
    expect(M7_PORTABLE_OUTER_FORMAT_VERSION).toBe(1);
    expect(archive.formatVersion).toBe(1);
    expect(parseM7PortableArchive(richText, OPTIONS).state.worldId).toBe(archive.state.worldId);

    const history = archive.objectiveHistory;
    const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
    expect(markerIndex).toBeGreaterThan(0);
    const missing = sealedHistory(history, (events) => {
      events[markerIndex] = events[markerIndex + 1]!;
    });
    expect(() => validateM7PortableHistoryV6(missing)).toThrow(ArchiveError);

    const extra = sealedHistory(history, (events) => {
      const marker = events[markerIndex]!;
      const last = events[events.length - 1]!;
      events[events.length - 1] = {
        ...marker,
        sequence: last.sequence,
        id: formatSequenceId('evt', last.sequence),
        monthIndex: last.monthIndex,
      } as M7ArchiveEvent;
    });
    expect(() => validateM7PortableHistoryV6(extra)).toThrow(ArchiveError);

    const beforeMarker = sealedHistory(history, (events) => {
      const suffix = events[markerIndex + 1]!;
      const first = events[0]!;
      events[0] = {
        ...suffix,
        sequence: first.sequence,
        id: formatSequenceId('evt', first.sequence),
        monthIndex: first.monthIndex,
      } as M7ArchiveEvent;
    });
    expect(() => validateM7PortableHistoryV6(beforeMarker)).toThrow(ArchiveError);

    const nonV7Suffix = sealedHistory(history, (events) => {
      const suffixIndex = markerIndex + 1;
      events[suffixIndex] = {
        ...events[suffixIndex]!,
        eventFormatVersion: 6,
      } as unknown as M7ArchiveEvent;
    });
    expect(() => validateM7PortableHistoryV6(nonV7Suffix)).toThrow(ArchiveError);
  });
});

describe('M7 migration (M6-P-05, M7-P-05)', () => {
  it('[M7-P-05] migrates a direct M6 source deterministically with preserved source bytes, unique v7 marker, 12 init events and civics', () => {
    const { m6Source, m6First } = data;
    const beforeState = canonicalJson(m6Source);
    const beforeEvents = canonicalJson(m6Source.events);
    const migration = migrateM6WorldToM7(m6Source, m6Source.events, { registry: REGISTRY });
    expect(canonicalJson(m6Source)).toBe(beforeState);
    expect(canonicalJson(m6Source.events)).toBe(beforeEvents);
    assertM7MigrationInvariants(migration, m6Source.worldId, m6Source.events);
    expect(hashM7WorldState(m6First.state)).toBe(hashM7WorldState(migration.state));
    expect(migration.state.civics).toEqual(m6Source.civics);
    expect(migration.state.events).toEqual(migration.history.events.slice(-M7_MAX_EVENTS));
    expect(migration.state.events.length).toBeLessThanOrEqual(M7_MAX_EVENTS);

    const migratedOrigin = `migrated:${migration.migrationId}`;
    const initial = createInitialSupernatural(
      { clock: m6Source.clock, eventSequence: m6Source.eventSequence, origin: migratedOrigin },
      PACK,
      RngStreams.fromSeed(m6Source.seed, M7_INIT_STREAMS),
    );
    expect(migration.state.supernatural).toEqual(initial.supernatural);
    expect(migration.history.events.slice(-12)).toEqual(initial.events);
    const appended = migration.history.events.slice(-13);
    expect(appended[0]).toEqual(migration.marker);
    expect(appended.slice(1).every((event) => (event as { readonly budgetClass?: string }).budgetClass === 'migration'))
      .toBe(true);

    const archive = createM7PortableArchive(migration.state, 1_700_000_000_000, migration.history.events, OPTIONS);
    const parsed = parseM7PortableArchive(serializeM7PortableArchive(archive), OPTIONS);
    expect(hashM7WorldState(parsed.state)).toBe(hashM7WorldState(migration.state));
    expect(parsed.state.civics).toEqual(m6Source.civics);
  });

  it('[M7-P-05] migrates every M0-M5 fixture chain to schema 9 with preserved source history and unique v7 marker', { timeout: 180_000 }, () => {
    const m0Text = fixtureText('m0-v1-save.json');
    const m0Validated = validateM0Archive(JSON.parse(m0Text) as unknown);
    const m0 = migrateM0ArchiveToM7(JSON.parse(m0Text) as unknown, { registry: REGISTRY });
    assertM7MigrationInvariants(m0, null, m0Validated.state.events);

    const m1Archive = reBindM1Fixture(JSON.parse(fixtureText('m1-v2-save.json')) as Parameters<typeof reBindM1Fixture>[0]);
    const m1Validated = validateM1Archive(m1Archive);
    const m1 = migrateM1ArchiveToM7(m1Archive, { registry: REGISTRY });
    assertM7MigrationInvariants(m1, null, m1Validated.state.events);

    const m2Source = createM2SourceForChain();
    const m2 = migrateM2SourceToM7(m2Source, { registry: REGISTRY });
    assertM7MigrationInvariants(m2, null, m2Source.events);

    const m3Text = fixtureText('m3-portable-archive.json');
    const m3Contents = parseM3PortableArchive(m3Text, createM3MapRegistry());
    const m3 = migrateM3PortableWorldToM7(m3Text, { registry: REGISTRY });
    assertM7MigrationInvariants(m3, null, m3Contents.objectiveEvents);

    const m4Text = fixtureText('m4-portable-archive.json');
    const m4Contents = parseM4PortableArchive(m4Text, { officeProvinceById: frozenM4OfficeProvinces() });
    const m4 = migrateM4PortableWorldToM7(m4Text, { registry: REGISTRY });
    assertM7MigrationInvariants(m4, null, m4Contents.objectiveEvents);

    const m5Text = fixtureText('m5-portable-archive.json');
    const m5Contents = parseM5PortableArchive(m5Text, M5_OPTIONS);
    const m5 = migrateM5PortableWorldToM7(m5Text, { registry: REGISTRY });
    assertM7MigrationInvariants(m5, null, m5Contents.objectiveEvents);

    for (const migration of [m0, m1, m2, m3, m4, m5]) {
      expect(migration.state.schemaVersion).toBe(M7_SCHEMA_VERSION);
      const initial = createInitialSupernatural(
        { clock: { monthIndex: migration.marker.monthIndex }, eventSequence: migration.state.eventSequence - 13, origin: migration.state.origin },
        PACK,
        RngStreams.fromSeed(migration.state.seed, M7_INIT_STREAMS),
      );
      expect(migration.state.supernatural).toEqual(initial.supernatural);
      expect(migration.state.engineVersion).toBe(M7_ENGINE_VERSION);
    }
  });

  it('[M7-P-05] property: migration is deterministic, idempotent and leaves generated M6 sources untouched', { timeout: 120_000 }, () => {
    const samples: string[] = [];
    fc.assert(
      fc.property(fc.stringMatching(/^m7-mig-[a-z0-9]{1,6}$/), (seed) => {
        samples.push(seed);
        const source = createM6World({ seed, registry: M6_REGISTRY });
        const sourceBefore = structuredClone(source);
        const first = migrateM6WorldToM7(source, source.events, { registry: REGISTRY });
        const second = migrateM6WorldToM7(source, source.events, { registry: REGISTRY });
        expect(source).toEqual(sourceBefore);
        expect(hashM7WorldState(second.state)).toBe(hashM7WorldState(first.state));
        expect(hashCanonical(second.state)).toBe(hashCanonical(first.state));
        expect(second.state.worldId).toBe(first.state.worldId);
        expect(second.migrationId).toBe(first.migrationId);
        expect(second.history.checksum).toBe(first.history.checksum);
        expect(second.header.checksum).toBe(first.header.checksum);
        expect(second.marker).toEqual(first.marker);
        expect(first.state.civics).toEqual(source.civics);
        expect(first.history.events.slice(0, source.events.length)).toEqual(source.events);
      }),
      { seed: 20261219, numRuns: 3 },
    );
    expect(samples).toHaveLength(3);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });
});

describe('M7 store, migration and isolation (M7-P-01, M7-P-05, M7-P-06, M7-P-07, M7-P-12)', () => {
  it('[M7-P-01] saves, reopens and lists every durable field of a rich schema-9 world in shinobi-chronicles-m7 v1', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { rich } = data;
    const store = openM7SaveStore({ indexedDB: factory, now: () => 50 });
    const outcome = await store.save(rich, rich.events, REGISTRY, { expectedPreviousRevision: null });
    expect(outcome.worldId).toBe(rich.worldId);
    expect(outcome.revision).toBe(rich.revision);
    expect(outcome.checksum).toBe(hashCanonical(rich));
    await expect(store.save(rich, rich.events, REGISTRY, { expectedPreviousRevision: rich.revision + 1 }))
      .rejects.toBeInstanceOf(M7SaveConflictError);
    store.close();

    const database = await openRawDatabase(factory, M7_INDEXEDDB_DATABASE_NAME);
    try {
      expect(database.version).toBe(M7_INDEXEDDB_DATABASE_VERSION);
      expect(M7_INDEXEDDB_DATABASE_NAME).toBe('shinobi-chronicles-m7');
      expect(M7_INDEXEDDB_DATABASE_VERSION).toBe(1);
      expect(M7_INDEXEDDB_OBJECT_STORE).toBe('m7Worlds');
      const transaction = database.transaction(M7_INDEXEDDB_OBJECT_STORE, 'readonly');
      expect(transaction.objectStore(M7_INDEXEDDB_OBJECT_STORE).keyPath).toBe('worldId');
    } finally {
      database.close();
    }

    const reopened = openM7SaveStore({ indexedDB: factory, now: () => 60 });
    const loaded = await reopened.loadM7(rich.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.revision).toBe(rich.revision);
      expect(loaded.state.clock.monthIndex).toBe(rich.clock.monthIndex);
      expect(hashM7WorldState(loaded.state)).toBe(hashM7WorldState(rich));
      expect(hashCanonical(loaded.state)).toBe(hashCanonical(rich));
      expect(loaded.state.supernatural).toEqual(rich.supernatural);
      expect(loaded.state.civics).toEqual(rich.civics);
      expect(loaded.state.sandbox).toEqual(rich.sandbox);
      expect(loaded.state.events).toEqual(rich.events);
      expect(new Set(loaded.state.events.map((event) => event.id)).size).toBe(loaded.state.events.length);
      expect(loaded.history.events).toEqual(rich.events);
      expect(loaded.header.formatVersion).toBe(M7_DURABLE_FORMAT_VERSION);
      expect(loaded.history.formatVersion).toBe(M7_PORTABLE_HISTORY_FORMAT_VERSION);
      expect(Object.keys(loaded.header.currentMonthBudgetCounts).sort()).toEqual([...M7_EVENT_BUDGET_CLASSES].sort());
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

  it('[M7-P-06] exports and installs into a fresh partition with identical canonical hash, supernatural slice and no duplicate events', { timeout: 120_000 }, async () => {
    const { rich } = data;
    const sourceFactory = new IDBFactory();
    const source = openM7SaveStore({ indexedDB: sourceFactory, dbName: 'm7-export-source', now: () => 10 });
    await source.save(rich, rich.events, REGISTRY, { expectedPreviousRevision: null });
    const text = await source.exportPortableArchive(rich.worldId, REGISTRY, 123);
    source.close();

    const targetFactory = new IDBFactory();
    const target = openM7SaveStore({ indexedDB: targetFactory, dbName: 'm7-export-target', now: () => 20 });
    const installed = await target.installPortableArchive(text, REGISTRY);
    expect(hashM7WorldState(installed)).toBe(hashM7WorldState(rich));
    const loaded = await target.loadM7(rich.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashCanonical(loaded.state)).toBe(hashCanonical(rich));
      expect(loaded.state.supernatural).toEqual(rich.supernatural);
      expect(loaded.state.civics).toEqual(rich.civics);
      expect(loaded.state.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 2_500 });
      expect(loaded.history.events).toEqual(rich.events);
      expect(loaded.history.events.filter((event) => event.type === 'artifact_recorded')).toHaveLength(
        rich.events.filter((event) => event.type === 'artifact_recorded').length,
      );
      expect(loaded.history.events.filter((event) => event.type === 'ruin_discovered')).toHaveLength(
        rich.events.filter((event) => event.type === 'ruin_discovered').length,
      );
    }
    const again = await target.installPortableArchive(text, REGISTRY);
    expect(hashM7WorldState(again)).toBe(hashM7WorldState(rich));
    expect(again.revision).toBe(rich.revision);
    const afterAgain = await target.loadM7(rich.worldId, REGISTRY);
    if (afterAgain.status === 'loaded') expect(afterAgain.history.events).toHaveLength(rich.events.length);
    target.close();
  });

  it('[M7-P-12] preserves a realm visitor location and counters across save/reopen and export/import', { timeout: 120_000 }, async () => {
    const { visitor } = data;
    const realm = visitor.supernatural.realms.find((entry) => entry.visitorCharacterId !== null)!;
    const visitorId = realm.visitorCharacterId!;
    const expectVisitor = (state: M7WorldState): void => {
      const loadedRealm = state.supernatural.realms.find((entry) => entry.realmId === realm.realmId)!;
      expect(loadedRealm.visitorCharacterId).toBe(visitorId);
      expect(loadedRealm.monthsInside).toBe(realm.monthsInside);
      expect(loadedRealm.trapMonths).toBe(realm.trapMonths);
      expect(loadedRealm.trialPasses).toBe(realm.trialPasses);
      expect(loadedRealm.fails).toBe(realm.fails);
      expect(loadedRealm.monthsInside).toBeGreaterThan(0);
      expect(loadedRealm.trapMonths).toBeGreaterThan(0);
      expect(loadedRealm.trialPasses).toBeGreaterThan(0);
      expect(loadedRealm.fails).toBeGreaterThan(0);
      const character = state.characters.find((entry) => entry.characterId === visitorId)!;
      expect(character.locationId).toBe(loadedRealm.realmLocationId);
    };

    const factory = new IDBFactory();
    const dbName = 'm7-store-visitor';
    const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 50 });
    await store.save(visitor, visitor.events, REGISTRY, { expectedPreviousRevision: null });
    store.close();
    const reopened = openM7SaveStore({ indexedDB: factory, dbName, now: () => 60 });
    const loaded = await reopened.loadM7(visitor.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashM7WorldState(loaded.state)).toBe(hashM7WorldState(visitor));
      expectVisitor(loaded.state);
    }
    const text = await reopened.exportPortableArchive(visitor.worldId, REGISTRY, 70);
    reopened.close();

    const target = openM7SaveStore({ indexedDB: new IDBFactory(), dbName: 'm7-store-visitor-target', now: () => 80 });
    const installed = await target.installPortableArchive(text, REGISTRY);
    expect(hashM7WorldState(installed)).toBe(hashM7WorldState(visitor));
    const installedLoaded = await target.loadM7(visitor.worldId, REGISTRY);
    expect(installedLoaded.status).toBe('loaded');
    if (installedLoaded.status === 'loaded') expectVisitor(installedLoaded.state);
    target.close();
  });

  it('[M7-P-07] isolates two worlds in one partition and keeps the per-world lock read-only for a second tab', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-store-isolation';
    const worldA = data.fresh;
    const worldB = data.rich;
    const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 50 });
    await store.save(worldA, worldA.events, REGISTRY, { expectedPreviousRevision: null });
    await store.save(worldB, worldB.events, REGISTRY, { expectedPreviousRevision: null });
    const aLoaded = await store.loadM7(worldA.worldId, REGISTRY);
    const bLoaded = await store.loadM7(worldB.worldId, REGISTRY);
    expect(aLoaded.status).toBe('loaded');
    expect(bLoaded.status).toBe('loaded');
    if (aLoaded.status !== 'loaded' || bLoaded.status !== 'loaded') return;
    expect(hashCanonical(aLoaded.state)).toBe(hashCanonical(worldA));
    expect(hashCanonical(bLoaded.state)).toBe(hashCanonical(worldB));
    expect(aLoaded.state.worldId).not.toBe(bLoaded.state.worldId);
    expect((await store.listWorlds(REGISTRY)).map((item) => item.worldId).sort(compareStableIds))
      .toEqual([worldA.worldId, worldB.worldId].sort(compareStableIds));

    const advancedA = data.advanced;
    const savedA = await store.save(advancedA, advancedA.events, REGISTRY, {
      expectedPreviousRevision: worldA.revision,
    });
    expect(savedA.worldId).toBe(worldA.worldId);
    const bAfter = await store.loadM7(worldB.worldId, REGISTRY);
    expect(bAfter.status).toBe('loaded');
    if (bAfter.status === 'loaded') {
      expect(hashCanonical(bAfter.state)).toBe(hashCanonical(worldB));
      expect(bAfter.history.events).toEqual(worldB.events);
    }
    const aAfter = await store.loadM7(worldA.worldId, REGISTRY);
    expect(aAfter.status).toBe('loaded');
    if (aAfter.status === 'loaded') expect(hashCanonical(aAfter.state)).toBe(hashCanonical(advancedA));
    store.close();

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

  it('[M7-P-05] migrates a stored M6 world atomically, preserves the M6 database bytes and is idempotent or conflicting', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const source = data.m6Source;
    const m6Store = openM6SaveStore({ indexedDB: factory, now: () => 10 });
    await m6Store.save(source, source.events, M6_REGISTRY, { expectedPreviousRevision: null });
    m6Store.close();
    const m6Before = await snapshotStoresRaw(factory, 'shinobi-chronicles-m6', ['m6Worlds', 'm6Checkpoints', 'm6Quarantine']);

    const dbName = 'm7-store-migrate-stored-m6';
    const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 1000 });
    const outcome = await store.migrateStoredM6World(source.worldId, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.sourceWorldId).toBe(source.worldId);
    expect(outcome.state.worldId).not.toBe(source.worldId);
    expect(outcome.state.schemaVersion).toBe(M7_SCHEMA_VERSION);
    expect(outcome.state.civics).toEqual(source.civics);
    expect(await snapshotStoresRaw(factory, 'shinobi-chronicles-m6', ['m6Worlds', 'm6Checkpoints', 'm6Quarantine']))
      .toEqual(m6Before);
    const loaded = await store.loadM7(outcome.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(outcome.state));

    const m7BeforeSecond = await snapshotM7Raw(factory, dbName);
    const second = await store.migrateStoredM6World(source.worldId, REGISTRY);
    expect(second.alreadyMigrated).toBe(true);
    expect(second.worldId).toBe(outcome.worldId);
    expect(second.migrationId).toBe(outcome.migrationId);
    expect(await snapshotM7Raw(factory, dbName)).toEqual(m7BeforeSecond);

    const m6Store2 = openM6SaveStore({ indexedDB: factory, now: () => 20 });
    await m6Store2.save(data.m6SourceAdvanced, data.m6SourceAdvanced.events, M6_REGISTRY, {
      expectedPreviousRevision: source.revision,
    });
    m6Store2.close();
    const m7BeforeConflict = await snapshotM7Raw(factory, dbName);
    await expect(store.migrateStoredM6World(source.worldId, REGISTRY))
      .rejects.toBeInstanceOf(M7MigrationConflictError);
    expect(await snapshotM7Raw(factory, dbName)).toEqual(m7BeforeConflict);
    store.close();
  });

  it('[M7-P-05] migrates portable M6 archives idempotently and rejects a changed source without target writes', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-store-migrate-portable-m6';
    const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 1000 });
    const outcome = await store.migratePortableM6World(data.m6ArchiveText, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.sourceWorldId).toBe(data.m6Source.worldId);
    const loaded = await store.loadM7(outcome.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(outcome.state));
    const second = await store.migratePortableM6World(data.m6ArchiveText, REGISTRY);
    expect(second.alreadyMigrated).toBe(true);
    expect(second.worldId).toBe(outcome.worldId);

    const before = await snapshotM7Raw(factory, dbName);
    await expect(store.migratePortableM6World(data.m6ArchiveTextAdvanced, REGISTRY))
      .rejects.toBeInstanceOf(M7MigrationConflictError);
    expect(await snapshotM7Raw(factory, dbName)).toEqual(before);
    store.close();
  });
});

describe('M7 interrupted writes (M7-P-02)', () => {
  it('[M7-P-02] fails save writes atomically, keeps the previous head/civics/economy/supernatural and allows a retry', { timeout: 120_000 }, async () => {
    const existing = data.fresh;
    const next = data.advanced;
    expect(next.revision).not.toBe(existing.revision);
    for (const targetStore of ['m7Worlds', 'm7Checkpoints'] as const) {
      const factory = new IDBFactory();
      const dbName = `m7-store-interrupted-${targetStore}`;
      const seeded = openM7SaveStore({ indexedDB: factory, dbName, now: () => 10 });
      await seeded.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
      seeded.close();

      const before = await snapshotM7Raw(factory, dbName);
      const failing = openM7SaveStore({
        indexedDB: failObjectStoreWrites(factory, targetStore, new Error(`simulated M7 ${targetStore} write failure`)),
        dbName,
        now: () => 100,
      });
      await expect(failing.save(next, next.events, REGISTRY, { expectedPreviousRevision: existing.revision }))
        .rejects.toThrow();
      failing.close();
      expect(await snapshotM7Raw(factory, dbName)).toEqual(before);

      const clean = openM7SaveStore({ indexedDB: factory, dbName, now: () => 200 });
      const loadedBeforeRetry = await clean.loadM7(existing.worldId, REGISTRY);
      expect(loadedBeforeRetry.status).toBe('loaded');
      if (loadedBeforeRetry.status === 'loaded') {
        const state = loadedBeforeRetry.state;
        expect(hashM7WorldState(state)).toBe(hashM7WorldState(existing));
        expect(state.civics).toEqual(existing.civics);
        expect(state.economy).toEqual(existing.economy);
        expect(state.supernatural).toEqual(existing.supernatural);
        expect(state.events).toEqual(existing.events);
      }
      const retried = await clean.save(next, next.events, REGISTRY, { expectedPreviousRevision: existing.revision });
      expect(retried.revision).toBe(next.revision);
      const loadedAfter = await clean.loadM7(next.worldId, REGISTRY);
      expect(loadedAfter.status).toBe('loaded');
      if (loadedAfter.status === 'loaded') {
        expect(hashM7WorldState(loadedAfter.state)).toBe(hashM7WorldState(next));
        expect(loadedAfter.state.civics).toEqual(next.civics);
        expect(loadedAfter.state.economy).toEqual(next.economy);
        expect(loadedAfter.state.supernatural).toEqual(next.supernatural);
      }
      clean.close();
    }
  });

  it('[M7-P-02] retries a failed save in the same session and keeps revision increments correct', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-store-interrupted-retry';
    const existing = data.fresh;
    const next = data.advanced;
    const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await store.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
    const retrying = openM7SaveStore({
      indexedDB: failOnNthObjectStoreWrites(factory, 'm7Worlds', new Error('one-shot failure'), 1),
      dbName,
      now: () => 20,
    });
    await expect(retrying.save(next, next.events, REGISTRY, { expectedPreviousRevision: existing.revision }))
      .rejects.toThrow(/one-shot failure/);
    const saved = await retrying.save(next, next.events, REGISTRY, { expectedPreviousRevision: existing.revision });
    expect(saved.revision).toBe(next.revision);
    const loaded = await retrying.loadM7(next.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(next));
    retrying.close();
    store.close();
  });

  it('[M7-P-02] recovers a damaged head from the previous checkpoint, quarantines it and never overwrites an unrecoverable head', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-store-checkpoint';
    const existing = data.fresh;
    const next = data.advanced;
    const seeded = openM7SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await seeded.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
    await seeded.save(next, next.events, REGISTRY, { expectedPreviousRevision: existing.revision });
    seeded.close();
    const beforeCorrupt = await snapshotM7Raw(factory, dbName);
    await putM7Head(factory, dbName, { worldId: existing.worldId, corrupt: true });

    const clean = openM7SaveStore({ indexedDB: factory, dbName, now: () => 20 });
    const recovered = await clean.loadM7(existing.worldId, REGISTRY);
    expect(recovered.status).toBe('recovered');
    if (recovered.status === 'recovered') {
      expect(recovered.quarantined).toBe(true);
      expect(hashM7WorldState(recovered.state)).toBe(hashM7WorldState(existing));
      expect(recovered.state.civics).toEqual(existing.civics);
      expect(recovered.state.economy).toEqual(existing.economy);
      expect(recovered.state.supernatural).toEqual(existing.supernatural);
    }
    const afterRecover = await snapshotM7Raw(factory, dbName);
    expect(afterRecover.m7Quarantine?.length).toBeGreaterThan(beforeCorrupt.m7Quarantine?.length ?? 0);
    clean.close();

    const noCheckpointFactory = new IDBFactory();
    const noCheckpointDb = 'm7-store-unrecoverable';
    const onlyHead = openM7SaveStore({ indexedDB: noCheckpointFactory, dbName: noCheckpointDb, now: () => 10 });
    await onlyHead.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
    onlyHead.close();
    await deleteM7Checkpoints(noCheckpointFactory, noCheckpointDb);
    await putM7Head(noCheckpointFactory, noCheckpointDb, { worldId: existing.worldId, corrupt: true });
    const rawBefore = await snapshotM7Raw(noCheckpointFactory, noCheckpointDb);
    const reader = openM7SaveStore({ indexedDB: noCheckpointFactory, dbName: noCheckpointDb, now: () => 20 });
    const corrupt = await reader.loadM7(existing.worldId, REGISTRY);
    expect(corrupt.status).toBe('corrupt');
    expect(await snapshotM7Raw(noCheckpointFactory, noCheckpointDb)).toEqual(rawBefore);
    await expect(reader.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null }))
      .rejects.toThrow(/damaged M7 head/);
    expect(await snapshotM7Raw(noCheckpointFactory, noCheckpointDb)).toEqual(rawBefore);
    reader.close();
  });

  it('[M7-P-02] interrupts a stored M6 migration atomically with no partial write or altered source', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const m6Store = openM6SaveStore({ indexedDB: factory, now: () => 10 });
    await m6Store.save(data.m6Source, data.m6Source.events, M6_REGISTRY, { expectedPreviousRevision: null });
    m6Store.close();
    const m6Before = await snapshotStoresRaw(factory, 'shinobi-chronicles-m6', ['m6Worlds', 'm6Checkpoints', 'm6Quarantine']);

    const dbName = 'm7-store-migrate-interrupted';
    const seeded = openM7SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await seeded.save(data.fresh, data.fresh.events, REGISTRY, { expectedPreviousRevision: null });
    seeded.close();
    const before = await snapshotM7Raw(factory, dbName);

    const failing = openM7SaveStore({
      indexedDB: failObjectStoreWrites(factory, 'm7Worlds', new Error('simulated M7 migration write failure')),
      dbName,
      now: () => 50,
    });
    await expect(failing.migrateStoredM6World(data.m6Source.worldId, REGISTRY)).rejects.toThrow();
    failing.close();
    expect(await snapshotM7Raw(factory, dbName)).toEqual(before);
    expect(await snapshotStoresRaw(factory, 'shinobi-chronicles-m6', ['m6Worlds', 'm6Checkpoints', 'm6Quarantine']))
      .toEqual(m6Before);

    const clean = openM7SaveStore({ indexedDB: factory, dbName, now: () => 200 });
    const loaded = await clean.loadM7(data.fresh.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(data.fresh));
    clean.close();
  });
});

describe('M7 checkpoint retention (M7-P-02)', () => {
  it('[M7-P-02] keeps only the newest three checkpoints after saving the same world five times', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-store-checkpoint-retention-repeat';
    const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 50 });
    const base = data.fresh;
    const states: M7WorldState[] = [];
    let expectedPreviousRevision: number | null = null;
    for (let index = 0; index < 5; index += 1) {
      const state = withRevision(base, base.revision + index);
      const outcome = await store.save(state, state.events, REGISTRY, { expectedPreviousRevision });
      expect(outcome.checkpointCreated).toBe(index > 0);
      states.push(state);
      expectedPreviousRevision = state.revision;
    }
    store.close();

    const raw = await snapshotM7Raw(factory, dbName);
    const checkpoints = raw.m7Checkpoints as Array<{
      checkpointId: string;
      worldId: string;
      revision: number;
    }>;
    expect(checkpoints.every((entry) => entry.worldId === base.worldId)).toBe(true);
    expect(checkpoints.map((entry) => entry.revision).sort((left, right) => left - right))
      .toEqual(states.slice(1, -1).map((state) => state.revision));
    expect(checkpoints.map((entry) => entry.checkpointId).sort(compareStableIds))
      .toEqual(states.slice(1, -1)
        .map((state) => `${base.worldId}@${state.revision}`)
        .sort(compareStableIds));

    const reopened = openM7SaveStore({ indexedDB: factory, dbName, now: () => 60 });
    const loaded = await reopened.loadM7(base.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      const last = states[states.length - 1]!;
      expect(loaded.revision).toBe(last.revision);
      expect(hashCanonical(loaded.state)).toBe(hashCanonical(last));
    }
    reopened.close();
  });

  it('[M7-P-02] trims a historically bloated world to three checkpoints on its next save', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-store-checkpoint-retention-bloated';
    const base = data.fresh;
    const seeded = openM7SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await seeded.save(base, base.events, REGISTRY, { expectedPreviousRevision: null });
    const second = withRevision(base, base.revision + 1);
    await seeded.save(second, second.events, REGISTRY, { expectedPreviousRevision: base.revision });
    seeded.close();

    const beforeBloat = await snapshotM7Raw(factory, dbName);
    const template = beforeBloat.m7Checkpoints![0] as Record<string, unknown>;
    expect(beforeBloat.m7Checkpoints).toHaveLength(1);
    const database = await openRawDatabase(factory, dbName);
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction('m7Checkpoints', 'readwrite');
        const checkpoints = transaction.objectStore('m7Checkpoints');
        for (let revision = 0; revision < 5; revision += 1) {
          checkpoints.put({
            ...structuredClone(template),
            checkpointId: `${base.worldId}@${revision}`,
            worldId: base.worldId,
            revision,
          });
        }
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      database.close();
    }
    expect((await snapshotM7Raw(factory, dbName)).m7Checkpoints).toHaveLength(5);

    const next = withRevision(base, base.revision + 2);
    const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 20 });
    const outcome = await store.save(next, next.events, REGISTRY, {
      expectedPreviousRevision: second.revision,
    });
    expect(outcome.checkpointCreated).toBe(true);
    store.close();

    const trimmed = await snapshotM7Raw(factory, dbName);
    const entries = trimmed.m7Checkpoints as Array<{
      checkpointId: string;
      worldId: string;
      revision: number;
    }>;
    expect(entries).toHaveLength(3);
    expect(entries.every((entry) => entry.worldId === base.worldId)).toBe(true);
    expect(entries.map((entry) => entry.revision).sort((left, right) => left - right))
      .toEqual([2, 3, 4]);
    expect(entries.map((entry) => entry.checkpointId).sort(compareStableIds))
      .toEqual([2, 3, 4].map((revision) => `${base.worldId}@${revision}`).sort(compareStableIds));
  });

  it('[M7-P-02] honors maxCheckpoints with a floor of one', { timeout: 120_000 }, async () => {
    for (const [maxCheckpoints, expectedKeys] of [[2, 2], [0, 1]] as const) {
      const factory = new IDBFactory();
      const dbName = `m7-store-checkpoint-retention-max-${maxCheckpoints}`;
      const store = openM7SaveStore({
        indexedDB: factory,
        dbName,
        now: () => 10,
        maxCheckpoints,
      });
      const base = data.fresh;
      const revisions: number[] = [];
      let expectedPreviousRevision: number | null = null;
      for (let index = 0; index < 5; index += 1) {
        const state = withRevision(base, base.revision + index);
        await store.save(state, state.events, REGISTRY, { expectedPreviousRevision });
        revisions.push(state.revision);
        expectedPreviousRevision = state.revision;
      }
      store.close();
      const entries = (await snapshotM7Raw(factory, dbName)).m7Checkpoints as Array<{
        revision: number;
      }>;
      expect(entries).toHaveLength(expectedKeys);
      expect(entries.map((entry) => entry.revision).sort((left, right) => left - right))
        .toEqual(revisions.slice(0, -1).slice(-expectedKeys));
    }
  });

  it('[M7-P-02] property: interleaved saves retain each world\'s newest three checkpoint revisions, load the latest head and recover from the newest kept checkpoint', { timeout: 240_000 }, async () => {
    const bases = [
      createM7World({ seed: 'm7-retention-property-a', registry: REGISTRY }),
      createM7World({ seed: 'm7-retention-property-b', registry: REGISTRY }),
      createM7World({ seed: 'm7-retention-property-c', registry: REGISTRY }),
    ];
    const retentionPlan = fc.tuple(
      fc.integer({ min: 1, max: 3 }),
      fc.integer({ min: 2, max: 6 }),
      fc.integer({ min: 1, max: 6 }),
      fc.integer({ min: 1, max: 6 }),
      fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 12, maxLength: 12 }),
    );
    let sawPruning = false;
    let sawInterleaving = false;
    await fc.assert(
      fc.asyncProperty(retentionPlan, async ([worldCount, firstCount, secondCount, thirdCount, picks]) => {
        const counts = [firstCount, secondCount, thirdCount].slice(0, worldCount);
        const remaining = [...counts];
        const schedule: number[] = [];
        for (const pick of picks) {
          if (remaining.every((value) => value === 0)) break;
          const start = pick % worldCount;
          for (let offset = 0; offset < worldCount; offset += 1) {
            const candidate = (start + offset) % worldCount;
            if (remaining[candidate]! > 0) {
              schedule.push(candidate);
              remaining[candidate]! -= 1;
              break;
            }
          }
        }
        for (let world = 0; world < worldCount; world += 1) {
          while (remaining[world]! > 0) {
            schedule.push(world);
            remaining[world]! -= 1;
          }
        }
        if (counts.some((count) => count >= 5)) sawPruning = true;
        if (schedule.some((world, index) => index > 0 && world !== schedule[index - 1])) {
          sawInterleaving = true;
        }

        const factory = new IDBFactory();
        const dbName = 'm7-store-checkpoint-retention-property';
        const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 100 });
        const revisionsByWorld: number[][] = bases.slice(0, worldCount).map(() => []);
        for (const worldIndex of schedule) {
          const base = bases[worldIndex]!;
          const revisions = revisionsByWorld[worldIndex]!;
          const state = withRevision(base, base.revision + revisions.length);
          const outcome = await store.save(state, state.events, REGISTRY, {
            expectedPreviousRevision: revisions.length === 0 ? null : revisions[revisions.length - 1]!,
          });
          expect(outcome.checkpointCreated).toBe(revisions.length > 0);
          revisions.push(state.revision);
        }

        const raw = await snapshotM7Raw(factory, dbName);
        const checkpoints = raw.m7Checkpoints as Array<{
          checkpointId: string;
          worldId: string;
          revision: number;
        }>;
        const activeWorldIds = new Set<string>(bases.slice(0, worldCount).map((base) => base.worldId));
        expect(checkpoints.every((entry) => activeWorldIds.has(entry.worldId))).toBe(true);

        for (let world = 0; world < worldCount; world += 1) {
          const base = bases[world]!;
          const revisions = revisionsByWorld[world]!;
          const expectedKept = revisions.slice(0, -1).slice(-3);
          const rows = checkpoints
            .filter((entry) => entry.worldId === base.worldId)
            .sort((left, right) => left.revision - right.revision);
          expect(rows.length).toBeLessThanOrEqual(3);
          expect(rows.map((entry) => entry.revision)).toEqual(expectedKept);
          expect(rows.map((entry) => entry.checkpointId).sort(compareStableIds))
            .toEqual(expectedKept.map((revision) => `${base.worldId}@${revision}`).sort(compareStableIds));

          const loaded = await store.loadM7(base.worldId, REGISTRY);
          expect(loaded.status).toBe('loaded');
          if (loaded.status === 'loaded') {
            const last = withRevision(base, revisions[revisions.length - 1]!);
            expect(loaded.revision).toBe(last.revision);
            expect(hashCanonical(loaded.state)).toBe(hashCanonical(last));
          }
        }

        const firstBase = bases[0]!;
        const firstRevisions = revisionsByWorld[0]!;
        await putM7Head(factory, dbName, { worldId: firstBase.worldId, corrupt: true });
        const recovered = await store.loadM7(firstBase.worldId, REGISTRY);
        expect(recovered.status).toBe('recovered');
        if (recovered.status === 'recovered') {
          const expectedRevision = firstRevisions[firstRevisions.length - 2]!;
          expect(recovered.quarantined).toBe(true);
          expect(recovered.revision).toBe(expectedRevision);
          expect(hashCanonical(recovered.state))
            .toBe(hashCanonical(withRevision(firstBase, expectedRevision)));
        }
        store.close();
      }),
      { seed: 20261221, numRuns: 24 },
    );
    expect(sawPruning).toBe(true);
    expect(sawInterleaving).toBe(true);
  });
});
