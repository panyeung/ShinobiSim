/**
 * Generates the frozen M3/M4/M5 portable archive fixtures and the absolute
 * compatibility pins (`tests/fixtures/compat-expected.json`).
 *
 * Every fixture byte comes from the repository's real writers; no JSON is
 * hand-authored. Re-running the script is byte-reproducible because every
 * seed, export timestamp and month count is a fixed constant.
 *
 * Usage: npx tsx tools/gen-compat-fixtures.mts
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  createM6PortableArchive,
  parseM6PortableArchive,
  serializeM6PortableArchive,
} from '../src/persistence/m6Archive';
import { migrateM5WorldToM6 } from '../src/persistence/m6Migration';
import {
  createM3PortableArchive,
  parseM3PortableArchive,
  serializeM3PortableArchive,
} from '../src/persistence/archive';
import {
  createM4PortableArchive,
  parseM4PortableArchive,
  serializeM4PortableArchive,
} from '../src/persistence/m4Archive';
import {
  createM5PortableArchive,
  parseM5PortableArchive,
  serializeM5PortableArchive,
} from '../src/persistence/m5Archive';
import { validateM0Archive } from '../src/persistence/legacyM0';
import { validateM1Archive } from '../src/persistence/legacyM1';
import { createM4World } from '../src/persistence/m4Migration';
import {
  migrateM0ArchiveToM5,
  migrateM1ArchiveToM5,
  migrateM2SourceToM5,
  migrateM3WorldToM5,
  migrateM4WorldToM5,
} from '../src/persistence/m5Migration';
import { normalizeM2Source } from '../src/persistence/m3Source';
import { parseM7PortableArchive } from '../src/persistence/m7Archive';
import { migrateM6WorldToM7 } from '../src/persistence/m7Migration';
import {
  createM8PortableArchive,
  createM8PortableHistoryV7,
  encodeM8PortableArchive,
  parseM8PortableArchive,
  type M8PortableArchiveBranch,
} from '../src/persistence/m8Archive';
import { migrateM7PortableWorldToM8, migrateM7WorldToM8 } from '../src/persistence/m8Migration';
import { advanceM3Month, executeCommand, type M3ArchiveBudgetContext } from '../src/simulation/core/engine';
import { advanceM4Month, type M4ArchiveBudgetContext } from '../src/simulation/core/m4Engine';
import { advanceM5Month } from '../src/simulation/core/m5Engine';
import { advanceM6Month } from '../src/simulation/core/m6Engine';
import { advanceM8Month, executeM8Command, type M8ArchiveBudgetContext } from '../src/simulation/core/m8Engine';
import { HASH_VERSION, hashCanonical } from '../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import { createM5ContentRegistry } from '../src/simulation/core/m5Content';
import { createM6ContentRegistry } from '../src/simulation/core/m6Content';
import { createM7ContentRegistry, m7Content } from '../src/simulation/core/m7Content';
import { createM8ContentRegistry } from '../src/simulation/core/m8Content';
import { hashM5WorldState, M5_OFFICE_PROVINCE_BY_ID } from '../src/simulation/core/m5State';
import { hashM6WorldState } from '../src/simulation/core/m6State';
import { hashM7WorldState } from '../src/simulation/core/m7State';
import { hashM8WorldState } from '../src/simulation/core/m8State';
import { createM6World } from '../src/simulation/core/m6WorldCreation';
import { createM8World, m8PrehistoryAdvanceCommandId } from '../src/simulation/core/m8WorldCreation';
import type { M5ArchiveEvent } from '../src/simulation/core/m5Types';
import type { M6ArchiveEvent } from '../src/simulation/core/m6Types';
import {
  M8_PORTABLE_HISTORY_FORMAT_VERSION,
  type M8ArchiveEvent,
  type M8BudgetClass,
  type M8WorldState,
} from '../src/simulation/core/m8Types';
import { createM4Registry, m4Content } from '../src/simulation/core/m4Content';
import { createM1Registry, createM3MapRegistry } from '../src/simulation/core/registry';
import { createM3World, createWorld } from '../src/simulation/core/state';
import { createM5World } from '../src/simulation/core/m5WorldCreation';
import { M5RunArchiveTracker } from './m5-harness';
import { m6NextArchive } from './m6-harness';

const EXPORTED_AT_EPOCH_MS = 1_700_000_000_000;
const MONTHS = 3;
const M2_SEED = 'compat-m2-1';
const M3_SEED = 'compat-m3-1';
const M4_SEED = 'compat-m4-1';
const M5_SEED = 'compat-m5-1';
const M6_SEED = 'compat-m6-1';
const M6_MONTHS = 36;
const M7_SEED = 'compat-m7-6';
const M7_MONTHS = 36;
const M8_SEED = 'compat-m8-1';
const M8_MONTHS = 36;
const FIXTURES_DIR = path.join(process.cwd(), 'tests', 'fixtures');

const M5_REGISTRY = createM5ContentRegistry();
const M5_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M6_REGISTRY = createM6ContentRegistry();
const M6_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M7_REGISTRY = createM7ContentRegistry();
const M7_OPTIONS = { content: m7Content(M7_REGISTRY) };
const M8_REGISTRY = createM8ContentRegistry();
const M8_DEFAULT_BRANCH: M8PortableArchiveBranch = {
  branchId: 'main',
  label: '主线',
  parentBranchId: null,
  forkRevision: null,
};

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function frozenM4OfficeProvinces(): Readonly<Record<string, string>> {
  const registry = createM4Registry();
  const content = m4Content(registry);
  return Object.fromEntries(registry.m3Map().offices.map((office) => {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`Frozen M4 content lacks a province for ${office.officeId}`);
    return [office.officeId, provinceId] as const;
  }));
}

function nextM3Archive(state: ReturnType<typeof createM3World>): M3ArchiveBudgetContext {
  const targetMonthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])),
    budget: {
      monthIndex: targetMonthIndex,
      targetMonthStatus: 'next',
      legacyEventCount: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= targetMonthIndex - 1).length,
    },
  };
}

function advanceM3Months(state: ReturnType<typeof createM3World>, months: number): ReturnType<typeof createM3World> {
  let current = state;
  for (let month = 0; month < months; month += 1) {
    const outcome = advanceM3Month({
      state: current,
      archive: nextM3Archive(current),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') throw new Error(`M3 month did not apply: ${outcome.result.status}`);
    current = outcome.state;
  }
  return current;
}

function nextM4Archive(state: ReturnType<typeof createM4World>): M4ArchiveBudgetContext {
  const targetMonthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])) as unknown as M4ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex: targetMonthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= targetMonthIndex - 1).length,
    },
  };
}

function advanceM4Months(state: ReturnType<typeof createM4World>, months: number): ReturnType<typeof createM4World> {
  let current = state;
  for (let month = 0; month < months; month += 1) {
    const outcome = advanceM4Month({
      state: current,
      archive: nextM4Archive(current),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') throw new Error(`M4 month did not apply: ${outcome.result.status}`);
    current = outcome.state;
  }
  return current;
}

interface M5AdvanceResult {
  readonly state: ReturnType<typeof createM5World>;
  readonly events: M5ArchiveEvent[];
}

function advanceM5Months(state: ReturnType<typeof createM5World>, months: number): M5AdvanceResult {
  let current = state;
  const tracker = new M5RunArchiveTracker(current);
  for (let month = 0; month < months; month += 1) {
    const outcome = advanceM5Month({
      state: current,
      archive: tracker.nextArchive(current),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') throw new Error(`M5 month did not apply: ${outcome.result.status}`);
    tracker.onAdvanceMonth(outcome.result.events);
    current = outcome.state;
  }
  return { state: current, events: tracker.events };
}

function buildM3FixtureText(): string {
  const registry = createM3MapRegistry();
  const fresh = createM3World({ seed: M3_SEED, registry });
  const state = advanceM3Months(fresh, MONTHS);
  const archive = createM3PortableArchive(state, EXPORTED_AT_EPOCH_MS, state.events, registry);
  return serializeM3PortableArchive(archive);
}

function buildM4FixtureText(): string {
  const registry = createM4Registry();
  const fresh = createM4World({ seed: M4_SEED, registry });
  const state = advanceM4Months(fresh, MONTHS);
  const archive = createM4PortableArchive(
    state,
    EXPORTED_AT_EPOCH_MS,
    state.events,
    { officeProvinceById: frozenM4OfficeProvinces() },
  );
  return serializeM4PortableArchive(archive);
}

function buildM5FixtureText(): { readonly text: string; readonly stateHash: string; readonly checksum: string; readonly eventCount: number } {
  const fresh = createM5World({ seed: M5_SEED, registry: M5_REGISTRY });
  const { state, events } = advanceM5Months(fresh, MONTHS);
  const archive = createM5PortableArchive(state, EXPORTED_AT_EPOCH_MS, events, M5_OPTIONS);
  return {
    text: serializeM5PortableArchive(archive),
    stateHash: hashM5WorldState(state),
    checksum: archive.checksum,
    eventCount: events.length,
  };
}

function buildM6FixtureText(): {
  readonly text: string;
  readonly stateHash: string;
  readonly checksum: string;
  readonly eventCount: number;
  readonly institutionCount: number;
  readonly knowledgeChangeCount: number;
} {
  let state = createM6World({ seed: M6_SEED, registry: M6_REGISTRY });
  // Keep the complete history from the archive floor: the rolling state window
  // drops old events, but the portable writer pins the v6 upgrade marker and
  // needs the full event list.
  const history: M6ArchiveEvent[] = [...(state.events as M6ArchiveEvent[])];
  for (let month = 0; month < M6_MONTHS; month += 1) {
    const outcome = advanceM6Month({
      state,
      archive: m6NextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') throw new Error(`M6 month did not apply: ${outcome.result.status}`);
    history.push(...(outcome.result.events as M6ArchiveEvent[]));
    state = outcome.state;
  }
  const archive = createM6PortableArchive(state, EXPORTED_AT_EPOCH_MS, history, M6_OPTIONS);
  const knowledgeChangeCount = history.filter((event) =>
    event.type === 'knowledge_invented'
    || event.type === 'knowledge_lost'
    || event.type === 'knowledge_transmitted').length;
  return {
    text: serializeM6PortableArchive(archive),
    stateHash: hashM6WorldState(state),
    checksum: archive.checksum,
    eventCount: history.length,
    institutionCount: state.civics.institutions.length,
    knowledgeChangeCount,
  };
}

function m8ContractFactsFor(state: M8WorldState): M8ArchiveBudgetContext['contractFactsById'] {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as M8ArchiveBudgetContext['contractFactsById'];
}

function m8CurrentArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  // Monthly events carry the `m8-month` id for normal advances and the
  // `m8-prehistory` id for historical-start prehistory; both are the single
  // `advance` source of their month.
  const monthlyIds = new Set([
    deriveStableId('cmd', `m8-month|${state.worldId}|${monthIndex}`),
    m8PrehistoryAdvanceCommandId(state.worldId, monthIndex),
  ]);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M8ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M8ArchiveEvent[]>();
  for (const event of current) {
    const entry = fieldsOf(event);
    if (!entry || entry.commandExecutionId === null) continue;
    const group = groups.get(entry.commandExecutionId) ?? [];
    group.push(event);
    groups.set(entry.commandExecutionId, group);
  }
  const emissions: M8ArchiveBudgetContext['budget']['emissions'] = current.flatMap((event) => {
    const entry = fieldsOf(event);
    if (!entry) return [];
    const { budgetClass, commandExecutionId } = entry;
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    let source: string;
    if (commandExecutionId === null) {
      source = budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (monthlyIds.has(commandExecutionId)) {
      source = 'advance';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    return [{
      budgetClass: budgetClass as M8BudgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' && typeof payload?.contractId === 'string'
        ? payload.contractId
        : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof payload?.settlementId === 'string' ? payload.settlementId : null)
        : null,
    }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: m8ContractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function m8NextArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: m8ContractFactsFor(state),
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

interface M8FixtureBuild {
  readonly text: string;
  readonly gzipBytes: Uint8Array;
  readonly stateHash: string;
  readonly checksum: string;
  readonly eventCount: number;
  readonly historicalSelectionCount: number;
  readonly ruinCount: number;
  readonly creatureCount: number;
  readonly artifactCount: number;
}

/**
 * Forward-compatibility canary (design §2.3): a real M8 world created from
 * seed `compat-m8-1` does one starting-month `select_start_character`, then
 * advances 36 months. The plain v2 envelope (`compression: 'none'`) and its
 * gzip twin (`compression: 'gzip'`, same document otherwise) come from the
 * real M8 writer/encoder; the complete event chain is accumulated because the
 * rolling state window drops older events.
 */
async function buildM8FixtureText(): Promise<M8FixtureBuild> {
  let state = createM8World({ seed: M8_SEED, registry: M8_REGISTRY });
  const history: M8ArchiveEvent[] = [...(state.events as M8ArchiveEvent[])];
  const current = state.politics.controlledCharacterId;
  const target = state.characters
    .filter((character) => character.status === 'living' && String(character.characterId) !== String(current ?? ''))
    .map((character) => String(character.characterId))
    .sort(compareStableIds)[0];
  if (target === undefined) throw new Error('M8 fixture: no living start character is available to select');
  const selection = executeM8Command(state, {
    kind: 'select_start_character',
    commandId: `${M8_SEED}:1`,
    actorId: 'player',
    characterId: target,
  }, m8CurrentArchive(state));
  if (selection.result.status !== 'applied') {
    throw new Error(`M8 fixture: select_start_character did not apply: ${selection.result.status}`);
  }
  state = selection.state;
  history.push(...selection.result.events);
  for (let month = 0; month < M8_MONTHS; month += 1) {
    const outcome = advanceM8Month({
      state,
      archive: m8NextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') {
      throw new Error(`M8 fixture: month ${month + 1} did not apply: ${outcome.result.status}`);
    }
    history.push(...(outcome.result.events as M8ArchiveEvent[]));
    state = outcome.state;
  }
  if (history.length !== state.eventSequence) {
    throw new Error(`M8 fixture history is incomplete: ${history.length} events vs head sequence ${state.eventSequence}`);
  }
  for (let index = 0; index < history.length; index += 1) {
    if (history[index]!.sequence !== index + 1) {
      throw new Error(`M8 fixture history sequence gap at index ${index}: ${history[index]!.sequence}`);
    }
  }
  const marker = history.find((event) => event.type === 'world_upgraded'
    && event.sequence === state.worldUpgradedSequence) as
    | { readonly id: string; readonly payload: Record<string, unknown> }
    | undefined;
  if (marker === undefined) throw new Error('M8 fixture: v8 world_upgraded marker is missing from history');
  const stringField = (key: string): string => {
    const value = marker.payload[key];
    if (typeof value !== 'string') throw new Error(`M8 fixture: marker payload ${key} is not a string`);
    return value;
  };
  const numberField = (key: string): number => {
    const value = marker.payload[key];
    if (typeof value !== 'number') throw new Error(`M8 fixture: marker payload ${key} is not a number`);
    return value;
  };
  const objectiveHistory = createM8PortableHistoryV7({
    formatVersion: M8_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: stringField('sourceWorldId'),
    sourceArchiveFloorSequence: numberField('sourceArchiveFloorSequence'),
    sourceLegacyEventsUnavailable: numberField('sourceLegacyEventsUnavailable'),
    sourceHistoryDigest: stringField('sourceHistoryDigest'),
    migrationId: stringField('migrationId'),
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: structuredClone(history),
  });
  const plainArchive = createM8PortableArchive({
    state,
    objectiveHistory,
    branch: M8_DEFAULT_BRANCH,
    exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
    compression: 'none',
  });
  const text = JSON.stringify(plainArchive);
  const gzipBytes = await encodeM8PortableArchive(plainArchive);
  if (gzipBytes[0] !== 0x1f || gzipBytes[1] !== 0x8b) {
    throw new Error('M8 fixture gzip encoding is unavailable in this runtime');
  }
  const parsedPlain = parseM8PortableArchive(text, { compression: 'none' });
  if (parsedPlain.kind !== 'm8') throw new Error('M8 fixture plain v2 envelope did not parse as M8');
  const stateHash = hashM8WorldState(state);
  if (hashM8WorldState(parsedPlain.archive.state) !== stateHash) {
    throw new Error('M8 fixture roundtrip changed its state hash');
  }
  return {
    text,
    gzipBytes,
    stateHash,
    checksum: plainArchive.checksum,
    eventCount: history.length,
    historicalSelectionCount: history.filter((event) => event.type === 'historical_start_selected').length,
    ruinCount: state.supernatural.ruins.length,
    creatureCount: state.supernatural.creatures.length,
    artifactCount: state.supernatural.artifacts.length,
  };
}

function chainPin(migration: ReturnType<typeof migrateM4WorldToM5>): {
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
  readonly hashM8WorldState: string;
} {
  const m6 = migrateM5WorldToM6(migration.state, migration.history.events, { registry: M6_REGISTRY });
  const m7 = migrateM6WorldToM7(m6.state, m6.history.events, { registry: M7_REGISTRY });
  const m8 = migrateM7WorldToM8(m7.state, m7.history.events, { registry: M8_REGISTRY });
  return {
    hashM5WorldState: hashM5WorldState(migration.state),
    migrationId: migration.migrationId,
    eventCount: migration.history.events.length,
    hashM6WorldState: hashM6WorldState(m6.state),
    hashM7WorldState: hashM7WorldState(m7.state),
    hashM8WorldState: hashM8WorldState(m8.state),
  };
}

function m0ChainPin(m0Text: string): {
  readonly inputSha256: string;
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
  readonly hashM8WorldState: string;
} {
  const raw: unknown = JSON.parse(m0Text);
  validateM0Archive(raw);
  return {
    inputSha256: sha256(m0Text),
    ...chainPin(migrateM0ArchiveToM5(raw, { registry: M5_REGISTRY })),
  };
}

function m1ChainPin(m1Text: string): {
  readonly inputSha256: string;
  readonly rebindNote: string;
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
  readonly hashM8WorldState: string;
} {
  const raw = JSON.parse(m1Text) as {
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
  };
  // The frozen M1 fixture carries the m1test pack, which the frozen M2->M3
  // migration refuses. Re-bind the same state/events to the production M1
  // registry manifest exactly as tests/persistence/m5Migration.test.ts does.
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
  validateM1Archive(archive);
  return {
    inputSha256: sha256(m1Text),
    rebindNote: 'fixture state re-bound to the production M1 registry manifest (m1test pack is refused by frozen M2->M3)',
    ...chainPin(migrateM1ArchiveToM5(archive, { registry: M5_REGISTRY })),
  };
}

function m2ChainPin(): {
  readonly seed: string;
  readonly months: number;
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
  readonly hashM8WorldState: string;
} {
  const registry = createM1Registry();
  let state = createWorld({ seed: M2_SEED, registry });
  for (let month = 1; month <= MONTHS; month += 1) {
    const advanced = executeCommand(state, {
      commandId: `${M2_SEED}-advance-${month}`,
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    if (advanced.result.status !== 'applied') throw new Error(`M2 month did not apply: ${advanced.result.status}`);
    state = advanced.state;
  }
  const snapshot = normalizeM2Source(state, state.events);
  return {
    seed: M2_SEED,
    months: MONTHS,
    ...chainPin(migrateM2SourceToM5(snapshot, { registry: M5_REGISTRY })),
  };
}

function m3FixtureChainPin(m3Text: string): {
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
  readonly hashM8WorldState: string;
} {
  const registry = createM3MapRegistry();
  const contents = parseM3PortableArchive(m3Text, registry);
  return chainPin(migrateM3WorldToM5(contents.state, contents.objectiveEvents, { registry: M5_REGISTRY }));
}

function m4FixtureChainPin(m4Text: string): {
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
  readonly hashM7WorldState: string;
  readonly hashM8WorldState: string;
} {
  const contents = parseM4PortableArchive(m4Text, { officeProvinceById: frozenM4OfficeProvinces() });
  return chainPin(migrateM4WorldToM5(contents.state, contents.objectiveEvents, { registry: M5_REGISTRY }));
}

function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function main(): Promise<void> {
  return runMain();
}

async function runMain(): Promise<void> {
  const m0Text = readFileSync(path.join(FIXTURES_DIR, 'm0-v1-save.json'), 'utf8');
  const m1Text = readFileSync(path.join(FIXTURES_DIR, 'm1-v2-save.json'), 'utf8');

  const m3Text = `${buildM3FixtureText()}\n`;
  const m4Text = `${buildM4FixtureText()}\n`;
  const m5Fixture = buildM5FixtureText();
  const m5Text = `${m5Fixture.text}\n`;
  const parsedM5 = parseM5PortableArchive(m5Text, M5_OPTIONS);
  if (hashM5WorldState(parsedM5.state) !== m5Fixture.stateHash) {
    throw new Error('M5 fixture roundtrip changed its state hash');
  }
  const m5ToM6 = migrateM5WorldToM6(parsedM5.state, parsedM5.objectiveEvents, { registry: M6_REGISTRY });
  const m5ToM7 = migrateM6WorldToM7(m5ToM6.state, m5ToM6.history.events, { registry: M7_REGISTRY });
  const m5ToM8 = migrateM7WorldToM8(m5ToM7.state, m5ToM7.history.events, { registry: M8_REGISTRY });
  const m6Fixture = buildM6FixtureText();
  const m6Text = `${m6Fixture.text}\n`;
  const parsedM6 = parseM6PortableArchive(m6Text, M6_OPTIONS);
  if (hashM6WorldState(parsedM6.state) !== m6Fixture.stateHash) {
    throw new Error('M6 fixture roundtrip changed its state hash');
  }
  const m6ToM7 = migrateM6WorldToM7(parsedM6.state, parsedM6.objectiveEvents, { registry: M7_REGISTRY });
  const m6ToM8 = migrateM7WorldToM8(m6ToM7.state, m6ToM7.history.events, { registry: M8_REGISTRY });
  // The committed M7 canary is a frozen input (like m0/m1): it predates the
  // D1 tithe and D39 seek_pact fixes, so regenerating it would change frozen
  // bytes (forbidden by design §2.3/§13). Read the committed bytes and derive
  // its M7 pins from them; never rewrite the file here.
  const m7Text = readFileSync(path.join(FIXTURES_DIR, 'm7-portable-archive.json'), 'utf8');
  const parsedM7 = parseM7PortableArchive(m7Text, M7_OPTIONS);
  const m7Envelope = JSON.parse(m7Text) as { readonly checksum: string };
  const m7Fixture = {
    stateHash: hashM7WorldState(parsedM7.state),
    checksum: m7Envelope.checksum,
    eventCount: parsedM7.objectiveEvents.length,
    ruinExplorationCount: parsedM7.objectiveEvents.filter((event) => event.type === 'ruin_explored').length,
    transferredArtifactCount: parsedM7.objectiveEvents.filter((event) =>
      event.type === 'artifact_moved' && (event.payload as { reason?: string }).reason === 'gifted').length,
    activePactCount: parsedM7.state.supernatural.pacts.length,
    awakenedCount: parsedM7.state.supernatural.awakened.length,
  };
  const m7ToM8 = migrateM7PortableWorldToM8(m7Text, { registry: M8_REGISTRY });
  const m8Fixture = await buildM8FixtureText();

  const expected = {
    schema: 'compat-expected/1',
    generator: 'tools/gen-compat-fixtures.mts',
    chains: {
      'm0-fixture': m0ChainPin(m0Text),
      'm1-fixture': m1ChainPin(m1Text),
      'm2-source': m2ChainPin(),
      'm3-portable': m3FixtureChainPin(m3Text),
      'm4-portable': m4FixtureChainPin(m4Text),
      'm7-portable': { hashM8WorldState: hashM8WorldState(m7ToM8.state) },
    },
    fixtures: {
      'm3-portable-archive.json': {
        seed: M3_SEED,
        monthsAdvanced: MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m3Text),
      },
      'm4-portable-archive.json': {
        seed: M4_SEED,
        monthsAdvanced: MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m4Text),
      },
      'm5-portable-archive.json': {
        seed: M5_SEED,
        monthsAdvanced: MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m5Text),
        hashM5WorldState: m5Fixture.stateHash,
        checksum: m5Fixture.checksum,
        eventCount: m5Fixture.eventCount,
        hashM6WorldState: hashM6WorldState(m5ToM6.state),
        hashM7WorldState: hashM7WorldState(m5ToM7.state),
        hashM8WorldState: hashM8WorldState(m5ToM8.state),
      },
      'm6-portable-archive.json': {
        seed: M6_SEED,
        monthsAdvanced: M6_MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m6Text),
        hashM6WorldState: m6Fixture.stateHash,
        checksum: m6Fixture.checksum,
        eventCount: m6Fixture.eventCount,
        institutionCount: m6Fixture.institutionCount,
        knowledgeChangeCount: m6Fixture.knowledgeChangeCount,
        hashM7WorldState: hashM7WorldState(m6ToM7.state),
        hashM8WorldState: hashM8WorldState(m6ToM8.state),
      },
      'm7-portable-archive.json': {
        seed: M7_SEED,
        monthsAdvanced: M7_MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m7Text),
        hashM7WorldState: m7Fixture.stateHash,
        checksum: m7Fixture.checksum,
        eventCount: m7Fixture.eventCount,
        ruinExplorationCount: m7Fixture.ruinExplorationCount,
        transferredArtifactCount: m7Fixture.transferredArtifactCount,
        activePactCount: m7Fixture.activePactCount,
        awakenedCount: m7Fixture.awakenedCount,
        hashM8WorldState: hashM8WorldState(m7ToM8.state),
      },
      'm8-portable-archive.json': {
        seed: M8_SEED,
        monthsAdvanced: M8_MONTHS,
        exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        sha256: sha256(m8Fixture.text),
        hashM8WorldState: m8Fixture.stateHash,
        checksum: m8Fixture.checksum,
        eventCount: m8Fixture.eventCount,
        historicalSelectionCount: m8Fixture.historicalSelectionCount,
        ruinCount: m8Fixture.ruinCount,
        creatureCount: m8Fixture.creatureCount,
        artifactCount: m8Fixture.artifactCount,
      },
    },
  };
  const expectedText = jsonText(expected);

  writeFileSync(path.join(FIXTURES_DIR, 'm3-portable-archive.json'), m3Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm4-portable-archive.json'), m4Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm5-portable-archive.json'), m5Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm6-portable-archive.json'), m6Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm8-portable-archive.json'), m8Fixture.text);
  writeFileSync(path.join(FIXTURES_DIR, 'm8-portable-archive.json.gz'), m8Fixture.gzipBytes);
  writeFileSync(path.join(FIXTURES_DIR, 'compat-expected.json'), expectedText);

  process.stdout.write('compat fixtures written:\n');
  process.stdout.write(`  m3-portable-archive.json sha256=${sha256(m3Text)}\n`);
  process.stdout.write(`  m4-portable-archive.json sha256=${sha256(m4Text)}\n`);
  process.stdout.write(`  m5-portable-archive.json sha256=${sha256(m5Text)} hash=${m5Fixture.stateHash}\n`);
  process.stdout.write(`  m6-portable-archive.json sha256=${sha256(m6Text)} hash=${m6Fixture.stateHash} months=${M6_MONTHS} institutions=${m6Fixture.institutionCount} knowledgeChanges=${m6Fixture.knowledgeChangeCount} hashM7=${hashM7WorldState(m6ToM7.state)} hashM8=${hashM8WorldState(m6ToM8.state)}\n`);
  process.stdout.write(`  m7-portable-archive.json sha256=${sha256(m7Text)} hash=${m7Fixture.stateHash} months=${M7_MONTHS} explorations=${m7Fixture.ruinExplorationCount} transferred=${m7Fixture.transferredArtifactCount} pacts=${m7Fixture.activePactCount} awakened=${m7Fixture.awakenedCount} events=${m7Fixture.eventCount} hashM8=${hashM8WorldState(m7ToM8.state)}\n`);
  process.stdout.write(`  m8-portable-archive.json sha256=${sha256(m8Fixture.text)} hash=${m8Fixture.stateHash} months=${M8_MONTHS} selections=${m8Fixture.historicalSelectionCount} ruins=${m8Fixture.ruinCount} creatures=${m8Fixture.creatureCount} artifacts=${m8Fixture.artifactCount} events=${m8Fixture.eventCount} gzipBytes=${m8Fixture.gzipBytes.byteLength}\n`);
  process.stdout.write(`  compat-expected.json sha256=${sha256(expectedText)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
