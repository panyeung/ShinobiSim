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
import { advanceM3Month, executeCommand, type M3ArchiveBudgetContext } from '../src/simulation/core/engine';
import { advanceM4Month, type M4ArchiveBudgetContext } from '../src/simulation/core/m4Engine';
import { advanceM5Month } from '../src/simulation/core/m5Engine';
import { advanceM6Month } from '../src/simulation/core/m6Engine';
import { hashCanonical } from '../src/simulation/core/hash';
import { deriveStableId } from '../src/simulation/core/ids';
import { createM5ContentRegistry } from '../src/simulation/core/m5Content';
import { createM6ContentRegistry } from '../src/simulation/core/m6Content';
import { hashM5WorldState, M5_OFFICE_PROVINCE_BY_ID } from '../src/simulation/core/m5State';
import { hashM6WorldState } from '../src/simulation/core/m6State';
import { createM6World } from '../src/simulation/core/m6WorldCreation';
import type { M5ArchiveEvent } from '../src/simulation/core/m5Types';
import type { M6ArchiveEvent } from '../src/simulation/core/m6Types';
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
const FIXTURES_DIR = path.join(process.cwd(), 'tests', 'fixtures');

const M5_REGISTRY = createM5ContentRegistry();
const M5_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M6_REGISTRY = createM6ContentRegistry();
const M6_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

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

function chainPin(migration: ReturnType<typeof migrateM4WorldToM5>): {
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
} {
  const m6 = migrateM5WorldToM6(migration.state, migration.history.events, { registry: M6_REGISTRY });
  return {
    hashM5WorldState: hashM5WorldState(migration.state),
    migrationId: migration.migrationId,
    eventCount: migration.history.events.length,
    hashM6WorldState: hashM6WorldState(m6.state),
  };
}

function m0ChainPin(m0Text: string): {
  readonly inputSha256: string;
  readonly hashM5WorldState: string;
  readonly migrationId: string;
  readonly eventCount: number;
  readonly hashM6WorldState: string;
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
} {
  const contents = parseM4PortableArchive(m4Text, { officeProvinceById: frozenM4OfficeProvinces() });
  return chainPin(migrateM4WorldToM5(contents.state, contents.objectiveEvents, { registry: M5_REGISTRY }));
}

function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function main(): void {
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
  const m6Fixture = buildM6FixtureText();
  const m6Text = `${m6Fixture.text}\n`;
  const parsedM6 = parseM6PortableArchive(m6Text, M6_OPTIONS);
  if (hashM6WorldState(parsedM6.state) !== m6Fixture.stateHash) {
    throw new Error('M6 fixture roundtrip changed its state hash');
  }

  const expected = {
    schema: 'compat-expected/1',
    generator: 'tools/gen-compat-fixtures.mts',
    chains: {
      'm0-fixture': m0ChainPin(m0Text),
      'm1-fixture': m1ChainPin(m1Text),
      'm2-source': m2ChainPin(),
      'm3-portable': m3FixtureChainPin(m3Text),
      'm4-portable': m4FixtureChainPin(m4Text),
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
      },
    },
  };
  const expectedText = jsonText(expected);

  writeFileSync(path.join(FIXTURES_DIR, 'm3-portable-archive.json'), m3Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm4-portable-archive.json'), m4Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm5-portable-archive.json'), m5Text);
  writeFileSync(path.join(FIXTURES_DIR, 'm6-portable-archive.json'), m6Text);
  writeFileSync(path.join(FIXTURES_DIR, 'compat-expected.json'), expectedText);

  process.stdout.write('compat fixtures written:\n');
  process.stdout.write(`  m3-portable-archive.json sha256=${sha256(m3Text)}\n`);
  process.stdout.write(`  m4-portable-archive.json sha256=${sha256(m4Text)}\n`);
  process.stdout.write(`  m5-portable-archive.json sha256=${sha256(m5Text)} hash=${m5Fixture.stateHash}\n`);
  process.stdout.write(`  m6-portable-archive.json sha256=${sha256(m6Text)} hash=${m6Fixture.stateHash} months=${M6_MONTHS} institutions=${m6Fixture.institutionCount} knowledgeChanges=${m6Fixture.knowledgeChangeCount}\n`);
  process.stdout.write(`  compat-expected.json sha256=${sha256(expectedText)}\n`);
}

main();
