import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  MAX_ARCHIVE_BYTES,
  createPortableArchive,
  serializePortableArchive,
} from '../../src/persistence/archive';
import { createM5ContentRegistry, m5Content } from '../../src/simulation/core/m5Content';
import { advanceM5Month, type M5ArchiveBudgetContext } from '../../src/simulation/core/m5Engine';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { M5_OFFICE_PROVINCE_BY_ID, createM5WorldStateSchema } from '../../src/simulation/core/m5State';
import { hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { createM1Registry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { createWorld, createM3World } from '../../src/simulation/core/state';
import { createM4World } from '../../src/persistence/m4Migration';
import { openM4SaveStore } from '../../src/persistence/m4Store';
import { openM3SaveStore } from '../../src/persistence/m3Store';
import { parseM5PortableArchive } from '../../src/persistence/m5Archive';
import { openM5SaveStore } from '../../src/persistence/m5Store';
import type { M5ArchiveEvent, M5WorldState } from '../../src/simulation/core/m5Types';
import {
  M5EngineService,
  M5ServiceError,
} from '../../src/workers/m5EngineService';
import type {
  M5AdvanceProgress,
  M5ArchiveHistoryPage,
  M5CharacterBiography,
  M5CharacterInspector,
  M5CharacterRoster,
  M5ClanView,
  M5EngineQuery,
  M5EngineQueryResult,
  M5WorldSummary,
} from '../../src/workers/m5Protocol';

const REGISTRY = createM5ContentRegistry();
const SCHEMA = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const CONTENT = m5Content(REGISTRY);

function serviceOn(factory: IDBFactory, dbName = 'm5-service-test'): M5EngineService {
  return new M5EngineService({
    store: openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000 }),
    registry: REGISTRY,
  });
}

function sandboxCommand(
  actorId: string,
  expectedRevision: number,
  commandId: string,
  lifespanScaleBp: number,
) {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'set_sandbox_settings',
    payload: { actingCharacterId: actorId, lifespanScaleBp },
  };
}

function advanceCommand(
  actorId: string,
  expectedRevision: number,
  commandId: string,
  months: number,
  interruptionPolicy: 'none' | 'important-events' = 'none',
) {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'advance',
    payload: { months, interruptionPolicy },
  };
}

async function expectServiceError(promise: Promise<unknown>, code: string): Promise<M5ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(M5ServiceError);
    expect((error as M5ServiceError).code).toBe(code);
    return error as M5ServiceError;
  }
  throw new Error(`expected M5ServiceError(${code}) but the promise resolved`);
}

async function expectRejectedAdvanceReuse(params: {
  readonly service: M5EngineService;
  readonly factory: IDBFactory;
  readonly dbName: string;
  readonly rawBefore: unknown[];
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly monthIndex: number;
  readonly months: number;
  readonly interruptionPolicy: 'none' | 'important-events';
}): Promise<void> {
  const progress: M5AdvanceProgress[] = [];
  const result = await params.service.advance(
    advanceCommand(params.actorId, params.expectedRevision, params.commandId, params.months, params.interruptionPolicy),
    (entry) => { progress.push(entry); },
  );
  expect(result).toMatchObject({
    status: 'rejected',
    commandId: params.commandId,
    revision: params.expectedRevision,
    code: 'COMMAND_ID_REUSED',
  });
  expect(progress).toEqual([]);
  expect(await readStoreRecords(params.factory, params.dbName, 'm5Worlds')).toEqual(params.rawBefore);
  const summary = queryValue(await params.service.query({ kind: 'world_summary' }), 'world_summary');
  expect(summary.revision).toBe(params.expectedRevision);
  expect(summary.monthIndex).toBe(params.monthIndex);
}

function assertValidState(state: M5WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

async function openRawDatabase(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return await new Promise((resolve, reject) => {
    const request = factory.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function readStoreRecords(
  factory: IDBFactory,
  dbName: string,
  storeName: string,
): Promise<unknown[]> {
  const database = await openRawDatabase(factory, dbName);
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readonly');
      const request = transaction.objectStore(storeName).getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(structuredClone(request.result));
    });
  } finally {
    database.close();
  }
}

function setLifeStreamRoll(
  state: M5WorldState,
  characterId: string,
  predicate: (roll: number) => boolean,
): void {
  const limit = 2 ** 53;
  const cutoff = limit - (limit % 10_000);
  let encoded: string | null = null;
  for (let candidate = 1n; candidate < 2_000_000n; candidate += 1n) {
    const next = splitmix64Next(candidate);
    const value = Number(next.value >> 11n);
    if (value >= cutoff) continue;
    if (predicate(value % 10_000)) {
      encoded = candidate.toString(16).padStart(16, '0');
      break;
    }
  }
  if (encoded === null) throw new Error(`no RNG state found for ${characterId}`);
  state.rng = rngSnapshotSchema.parse({
    ...state.rng,
    streams: { ...state.rng.streams, [`character.life.${characterId}`]: encoded },
  });
}

function forceMortality(state: M5WorldState, dyingCharacterIds: readonly string[]): void {
  const dying = new Set(dyingCharacterIds);
  for (const character of state.characters) {
    setLifeStreamRoll(
      state,
      character.characterId,
      dying.has(character.characterId) ? (roll) => roll < 50 : (roll) => roll >= 9_000,
    );
  }
}

function nextArchive(state: M5WorldState): M5ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])) as unknown as NonNullable<M5ArchiveBudgetContext['contractFactsById']>,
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

function queryValue(result: M5EngineQueryResult, kind: 'world_summary'): M5WorldSummary;
function queryValue(result: M5EngineQueryResult, kind: 'character_roster'): M5CharacterRoster;
function queryValue(result: M5EngineQueryResult, kind: 'character_inspector'): M5EngineQueryResult extends unknown ? Extract<M5EngineQueryResult, { kind: 'character_inspector' }>['value'] : never;
function queryValue(result: M5EngineQueryResult, kind: 'clan_view'): M5ClanView;
function queryValue(result: M5EngineQueryResult, kind: 'recent_events'): readonly M5ArchiveEvent[];
function queryValue(result: M5EngineQueryResult, kind: 'archive_history'): M5ArchiveHistoryPage;
function queryValue(result: M5EngineQueryResult, kind: 'character_biography'): Extract<M5EngineQueryResult, { kind: 'character_biography' }>['value'];
function queryValue(result: M5EngineQueryResult, kind: M5EngineQueryResult['kind']): unknown {
  if (result.kind !== kind) throw new Error(`expected ${kind}, got ${result.kind}`);
  return result.value;
}

describe('M5 engine worker service', () => {
  it('runs create → command → advance → save → load → export → import through real M5 engine and persistence', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-flow';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m5-service-flow');
    assertValidState(created);
    const controlledId = created.politics.controlledCharacterId!;
    expect(created.clock.monthIndex).toBe(0);
    expect(created.revision).toBe(0);

    const command = await service.execute(sandboxCommand(controlledId, 0, 'cmd-sandbox', 2_500));
    expect(command).toMatchObject({ status: 'applied', commandId: 'cmd-sandbox', revision: 1, duplicate: false });
    if (command.status !== 'applied') throw new Error('sandbox command rejected');

    const observer = openM5SaveStore({ indexedDB: factory, dbName });
    const progress: M5AdvanceProgress[] = [];
    const persistedDuringProgress: Array<{ revision: number; monthIndex: number }> = [];
    const advanced = await service.advance(
      advanceCommand(controlledId, 1, 'cmd-advance-flow', 2),
      async (entry) => {
        progress.push(entry);
        const stored = await observer.loadM5(created.worldId, REGISTRY);
        expect(stored.status).toBe('loaded');
        if (stored.status === 'loaded') {
          persistedDuringProgress.push({ revision: stored.state.revision, monthIndex: stored.state.clock.monthIndex });
          expect(stored.state.revision).toBe(entry.revision);
          expect(stored.state.clock.monthIndex).toBe(entry.monthIndex);
        }
      },
    );
    expect(advanced.status).toBe('applied');
    if (advanced.status !== 'applied') throw new Error('advance rejected');
    expect(advanced.revision).toBe(3);
    expect(advanced.commandId).toBe('cmd-advance-flow');
    expect(advanced.events.length).toBeGreaterThan(0);
    expect(progress).toEqual([
      { completedMonths: 1, totalMonths: 2, revision: 2, monthIndex: 1 },
      { completedMonths: 2, totalMonths: 2, revision: 3, monthIndex: 2 },
    ]);
    expect(persistedDuringProgress).toEqual([
      { revision: 2, monthIndex: 1 },
      { revision: 3, monthIndex: 2 },
    ]);

    const saved = await service.save();
    expect(saved.worldId).toBe(created.worldId);
    expect(saved.revision).toBe(3);
    expect(saved.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);

    const loaded = await service.load(created.worldId);
    assertValidState(loaded);
    expect(loaded.clock.monthIndex).toBe(2);
    expect(loaded.revision).toBe(3);
    expect(loaded.sandbox.lifespanScaleBp).toBe(2_500);
    const persistedHead = await observer.loadM5(created.worldId, REGISTRY);
    expect(persistedHead.status).toBe('loaded');
    if (persistedHead.status === 'loaded') {
      expect(hashCanonical(loaded)).toBe(hashCanonical(persistedHead.state));
    }

    const text = await service.exportPortable(created.worldId);
    const parsed = parseM5PortableArchive(text, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID });
    expect(parsed.state.worldId).toBe(created.worldId);
    expect(hashCanonical(parsed.state)).toBe(hashCanonical(loaded));

    const targetService = serviceOn(new IDBFactory(), 'm5-service-flow-import');
    const imported = await targetService.importPortable(text);
    expect(hashCanonical(imported)).toBe(hashCanonical(loaded));
    const reopened = await targetService.load(created.worldId);
    expect(hashCanonical(reopened)).toBe(hashCanonical(loaded));
    expect(reopened.sandbox.lifespanScaleBp).toBe(2_500);

    service.close();
    observer.close();
    targetService.close();
  });

  it('cancels advance at a month boundary, resumes the same command and preserves duplicate/stale semantics', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-cancel';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m5-service-cancel');
    const controlledId = created.politics.controlledCharacterId!;
    const progress: M5AdvanceProgress[] = [];

    const cancelled = await service.advance(
      advanceCommand(controlledId, 0, 'cmd-advance-cancel', 3),
      async (entry) => {
        progress.push(entry);
        if (entry.completedMonths === 1) {
          await expect(service.handle({ type: 'cancel', commandId: 'cmd-advance-cancel' })).resolves.toBe(true);
        }
      },
    );
    expect(cancelled.status).toBe('cancelled');
    if (cancelled.status !== 'cancelled') throw new Error('expected cancelled advance');
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      commandId: 'cmd-advance-cancel',
      monthsCompleted: 1,
      monthsRequested: 3,
      revision: 1,
    });
    expect(progress).toEqual([{ completedMonths: 1, totalMonths: 3, revision: 1, monthIndex: 1 }]);

    const observer = openM5SaveStore({ indexedDB: factory, dbName });
    const afterCancel = await observer.loadM5(created.worldId, REGISTRY);
    expect(afterCancel.status).toBe('loaded');
    if (afterCancel.status === 'loaded') {
      expect(afterCancel.state.clock.monthIndex).toBe(1);
      expect(afterCancel.state.revision).toBe(1);
    }

    const resumedProgress: M5AdvanceProgress[] = [];
    const resumed = await service.advance(
      advanceCommand(controlledId, 1, 'cmd-advance-cancel', 3),
      (entry) => { resumedProgress.push(entry); },
    );
    expect(resumed.status).toBe('applied');
    if (resumed.status !== 'applied') throw new Error('expected resumed advance applied');
    expect(resumed.revision).toBe(3);
    expect(resumedProgress.map((entry) => entry.completedMonths)).toEqual([2, 3]);

    const duplicate = await service.advance(advanceCommand(controlledId, 0, 'cmd-advance-cancel', 3));
    expect(duplicate).toEqual({
      status: 'duplicate',
      commandId: 'cmd-advance-cancel',
      revision: 3,
      duplicate: true,
    });

    const reused = await service.advance(advanceCommand(controlledId, 0, 'cmd-advance-cancel', 2));
    expect(reused).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-advance-cancel',
      revision: 3,
      code: 'COMMAND_ID_REUSED',
    });

    const stale = await service.advance(advanceCommand(controlledId, 0, 'cmd-advance-stale', 1));
    expect(stale).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-advance-stale',
      revision: 3,
      code: 'STALE_REVISION',
    });
    const summary = queryValue(await service.query({ kind: 'world_summary' }), 'world_summary');
    expect(summary.monthIndex).toBe(3);
    expect(summary.revision).toBe(3);

    service.close();
    observer.close();
  });

  it('preserves advance command-id identity across service reload after an applied advance', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-reload-applied';
    const first = serviceOn(factory, dbName);
    const created = await first.create('m5-service-reload-applied');
    const controlledId = created.politics.controlledCharacterId!;
    const otherActorId = String(created.characters.find((character) =>
      String(character.characterId) !== controlledId && character.status === 'living')!.characterId);
    const applied = await first.advance(advanceCommand(controlledId, 0, 'cmd-reload-applied', 2));
    expect(applied.status).toBe('applied');
    if (applied.status !== 'applied') throw new Error('expected applied advance');
    expect(applied.revision).toBe(2);
    first.close();

    const second = serviceOn(factory, dbName);
    const loaded = await second.load(created.worldId);
    expect(loaded.revision).toBe(2);
    expect(loaded.clock.monthIndex).toBe(2);
    const rawBefore = await readStoreRecords(factory, dbName, 'm5Worlds');
    const progress: M5AdvanceProgress[] = [];

    const duplicate = await second.advance(
      advanceCommand(controlledId, 2, 'cmd-reload-applied', 2),
      (entry) => { progress.push(entry); },
    );
    expect(duplicate).toEqual({
      status: 'duplicate',
      commandId: 'cmd-reload-applied',
      revision: 2,
      duplicate: true,
    });

    const changedMonths = await second.advance(
      advanceCommand(controlledId, 2, 'cmd-reload-applied', 4),
      (entry) => { progress.push(entry); },
    );
    expect(changedMonths).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-reload-applied',
      revision: 2,
      code: 'COMMAND_ID_REUSED',
    });

    const changedPolicy = await second.advance(
      advanceCommand(controlledId, 2, 'cmd-reload-applied', 2, 'important-events'),
      (entry) => { progress.push(entry); },
    );
    expect(changedPolicy).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-reload-applied',
      revision: 2,
      code: 'COMMAND_ID_REUSED',
    });

    const changedActor = await second.advance(
      advanceCommand(otherActorId, 2, 'cmd-reload-applied', 2),
      (entry) => { progress.push(entry); },
    );
    expect(changedActor).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-reload-applied',
      revision: 2,
      code: 'COMMAND_ID_REUSED',
    });

    expect(progress).toEqual([]);
    expect(await readStoreRecords(factory, dbName, 'm5Worlds')).toEqual(rawBefore);
    const summary = queryValue(await second.query({ kind: 'world_summary' }), 'world_summary');
    expect(summary.revision).toBe(2);
    expect(summary.monthIndex).toBe(2);
    second.close();
  });

  it('preserves advance command-id identity across service reload after a cancelled advance', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-reload-cancelled';
    const first = serviceOn(factory, dbName);
    const created = await first.create('m5-service-reload-cancelled');
    const controlledId = created.politics.controlledCharacterId!;
    const cancelled = await first.advance(
      advanceCommand(controlledId, 0, 'cmd-reload-cancel', 3),
      async (entry) => {
        if (entry.completedMonths === 1) {
          await expect(first.handle({ type: 'cancel', commandId: 'cmd-reload-cancel' })).resolves.toBe(true);
        }
      },
    );
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      commandId: 'cmd-reload-cancel',
      monthsCompleted: 1,
      monthsRequested: 3,
      revision: 1,
    });
    first.close();

    const second = serviceOn(factory, dbName);
    const loaded = await second.load(created.worldId);
    expect(loaded.revision).toBe(1);
    expect(loaded.clock.monthIndex).toBe(1);
    const rawBefore = await readStoreRecords(factory, dbName, 'm5Worlds');
    const progress: M5AdvanceProgress[] = [];

    const changedFewer = await second.advance(
      advanceCommand(controlledId, 1, 'cmd-reload-cancel', 2),
      (entry) => { progress.push(entry); },
    );
    expect(changedFewer).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-reload-cancel',
      revision: 1,
      code: 'COMMAND_ID_REUSED',
    });

    const changedMore = await second.advance(
      advanceCommand(controlledId, 1, 'cmd-reload-cancel', 4),
      (entry) => { progress.push(entry); },
    );
    expect(changedMore).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-reload-cancel',
      revision: 1,
      code: 'COMMAND_ID_REUSED',
    });

    const changedPolicy = await second.advance(
      advanceCommand(controlledId, 1, 'cmd-reload-cancel', 3, 'important-events'),
      (entry) => { progress.push(entry); },
    );
    expect(changedPolicy).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-reload-cancel',
      revision: 1,
      code: 'COMMAND_ID_REUSED',
    });
    expect(progress).toEqual([]);
    expect(await readStoreRecords(factory, dbName, 'm5Worlds')).toEqual(rawBefore);
    const unchanged = queryValue(await second.query({ kind: 'world_summary' }), 'world_summary');
    expect(unchanged.revision).toBe(1);
    expect(unchanged.monthIndex).toBe(1);

    const resumed = await second.advance(
      advanceCommand(controlledId, 1, 'cmd-reload-cancel', 3),
      (entry) => { progress.push(entry); },
    );
    expect(resumed.status).toBe('applied');
    if (resumed.status !== 'applied') throw new Error('expected resumed advance applied');
    expect(resumed.revision).toBe(3);
    expect(progress.map((entry) => entry.completedMonths)).toEqual([2, 3]);
    second.close();
  });

  it('[M5-18] fast-check: preserves advance command-id identity across service reload for generated payload pairs', { timeout: 120_000 }, async () => {
    const policyArb = fc.constantFrom<'none' | 'important-events'>('none', 'important-events');
    const coverage = {
      duplicate: 0,
      reusedMonths: 0,
      reusedInterruptionPolicy: 0,
      reusedActor: 0,
      freshIdApplied: 0,
    };
    await fc.assert(fc.asyncProperty(
      fc.record({
        months1: fc.integer({ min: 1, max: 3 }),
        policy1: policyArb,
        months2: fc.integer({ min: 1, max: 4 }),
        policy2: policyArb,
        actor2Other: fc.boolean(),
        commandIdMode: fc.constantFrom<'same' | 'fresh'>('same', 'fresh'),
      }),
      async ({ months1, policy1, months2, policy2, actor2Other, commandIdMode }) => {
        const factory = new IDBFactory();
        const dbName = 'm5-service-prop-reload-applied';
        const originalId = 'cmd-prop-reload-applied';
        const first = serviceOn(factory, dbName);
        const created = await first.create(dbName);
        const controlledId = created.politics.controlledCharacterId!;
        const otherActorId = String(created.characters.find((character) =>
          String(character.characterId) !== controlledId && character.status === 'living')!.characterId);
        const applied = await first.advance(advanceCommand(controlledId, 0, originalId, months1, policy1));
        expect(applied.status).toBe('applied');
        if (applied.status !== 'applied') throw new Error(`expected applied advance setup, got ${applied.status}`);
        expect(applied.revision).toBe(months1);
        first.close();

        const second = serviceOn(factory, dbName);
        try {
          const loaded = await second.load(created.worldId);
          expect(loaded.revision).toBe(months1);
          expect(loaded.clock.monthIndex).toBe(months1);
          const rawBefore = await readStoreRecords(factory, dbName, 'm5Worlds');

          const duplicateProgress: M5AdvanceProgress[] = [];
          const duplicate = await second.advance(
            advanceCommand(controlledId, months1, originalId, months1, policy1),
            (entry) => { duplicateProgress.push(entry); },
          );
          expect(duplicate).toEqual({
            status: 'duplicate',
            commandId: originalId,
            revision: months1,
            duplicate: true,
          });
          expect(duplicateProgress).toEqual([]);
          expect(await readStoreRecords(factory, dbName, 'm5Worlds')).toEqual(rawBefore);
          coverage.duplicate += 1;

          const changedMonths = months2 !== months1 ? months2 : (months1 % 4) + 1;
          await expectRejectedAdvanceReuse({
            service: second,
            factory,
            dbName,
            rawBefore,
            commandId: originalId,
            actorId: controlledId,
            expectedRevision: months1,
            monthIndex: months1,
            months: changedMonths,
            interruptionPolicy: policy1,
          });
          coverage.reusedMonths += 1;

          const changedPolicy = policy2 !== policy1
            ? policy2
            : (policy1 === 'none' ? 'important-events' : 'none');
          await expectRejectedAdvanceReuse({
            service: second,
            factory,
            dbName,
            rawBefore,
            commandId: originalId,
            actorId: controlledId,
            expectedRevision: months1,
            monthIndex: months1,
            months: months1,
            interruptionPolicy: changedPolicy,
          });
          coverage.reusedInterruptionPolicy += 1;

          await expectRejectedAdvanceReuse({
            service: second,
            factory,
            dbName,
            rawBefore,
            commandId: originalId,
            actorId: otherActorId,
            expectedRevision: months1,
            monthIndex: months1,
            months: months1,
            interruptionPolicy: policy1,
          });
          coverage.reusedActor += 1;

          if (commandIdMode === 'same') {
            const generatedActorId = actor2Other ? otherActorId : controlledId;
            const identical = months2 === months1 && policy2 === policy1 && !actor2Other;
            if (identical) {
              const generatedProgress: M5AdvanceProgress[] = [];
              const generated = await second.advance(
                advanceCommand(controlledId, months1, originalId, months2, policy2),
                (entry) => { generatedProgress.push(entry); },
              );
              expect(generated).toEqual({
                status: 'duplicate',
                commandId: originalId,
                revision: months1,
                duplicate: true,
              });
              expect(generatedProgress).toEqual([]);
              expect(await readStoreRecords(factory, dbName, 'm5Worlds')).toEqual(rawBefore);
              coverage.duplicate += 1;
            } else {
              await expectRejectedAdvanceReuse({
                service: second,
                factory,
                dbName,
                rawBefore,
                commandId: originalId,
                actorId: generatedActorId,
                expectedRevision: months1,
                monthIndex: months1,
                months: months2,
                interruptionPolicy: policy2,
              });
            }
          } else {
            // Only the controlled character is authorized to act (m5Engine.ts), so a
            // fresh command id applies normally with actor1 even when actor2 is another living character.
            const freshId = 'cmd-prop-reload-fresh';
            const beforeFresh = queryValue(await second.query({ kind: 'world_summary' }), 'world_summary');
            const freshProgress: M5AdvanceProgress[] = [];
            const fresh = await second.advance(
              advanceCommand(controlledId, beforeFresh.revision, freshId, months2, policy2),
              (entry) => { freshProgress.push(entry); },
            );
            expect(fresh.status).toBe('applied');
            if (fresh.status !== 'applied') throw new Error(`expected fresh-id advance applied, got ${fresh.status}`);
            expect(fresh.commandId).toBe(freshId);
            expect(fresh.revision).toBe(beforeFresh.revision + months2);
            expect(fresh.duplicate).toBe(false);
            expect(freshProgress).toEqual(Array.from({ length: months2 }, (_, index) => ({
              completedMonths: index + 1,
              totalMonths: months2,
              revision: beforeFresh.revision + index + 1,
              monthIndex: beforeFresh.monthIndex + index + 1,
            })));
            const afterFresh = queryValue(await second.query({ kind: 'world_summary' }), 'world_summary');
            expect(afterFresh.revision).toBe(beforeFresh.revision + months2);
            expect(afterFresh.monthIndex).toBe(beforeFresh.monthIndex + months2);
            coverage.freshIdApplied += 1;
          }
        } finally {
          second.close();
        }
      },
    ), { seed: 343, numRuns: 4 });
    expect(coverage.duplicate).toBeGreaterThan(0);
    expect(coverage.reusedMonths).toBeGreaterThan(0);
    expect(coverage.reusedInterruptionPolicy).toBeGreaterThan(0);
    expect(coverage.reusedActor).toBeGreaterThan(0);
    expect(coverage.freshIdApplied).toBeGreaterThan(0);
  });

  it('[M5-18] fast-check: preserves advance command-id identity across service reload after a cancelled advance for generated payload pairs', { timeout: 120_000 }, async () => {
    const policyArb = fc.constantFrom<'none' | 'important-events'>('none', 'important-events');
    const coverage = {
      resumedSamePayload: 0,
      reusedMonths: 0,
      reusedInterruptionPolicy: 0,
      reusedActor: 0,
    };
    const setupArb = fc.record({
      months1: fc.integer({ min: 2, max: 3 }),
      policy1: policyArb,
      months2: fc.integer({ min: 1, max: 4 }),
      policy2: policyArb,
      actor2Other: fc.boolean(),
    });
    const propertyArb = setupArb.chain((base) => fc.record({
      cancelAfter: fc.integer({ min: 1, max: base.months1 - 1 }),
    }).map(({ cancelAfter }) => ({ ...base, cancelAfter })));
    await fc.assert(fc.asyncProperty(
      propertyArb,
      async ({ months1, policy1, months2, policy2, actor2Other, cancelAfter }) => {
        const factory = new IDBFactory();
        const dbName = 'm5-service-prop-reload-cancelled';
        const originalId = 'cmd-prop-reload-cancelled';
        const first = serviceOn(factory, dbName);
        const created = await first.create(dbName);
        const controlledId = created.politics.controlledCharacterId!;
        const otherActorId = String(created.characters.find((character) =>
          String(character.characterId) !== controlledId && character.status === 'living')!.characterId);
        const cancelled = await first.advance(
          advanceCommand(controlledId, 0, originalId, months1, policy1),
          async (entry) => {
            if (entry.completedMonths === cancelAfter) {
              await expect(first.handle({ type: 'cancel', commandId: originalId })).resolves.toBe(true);
            }
          },
        );
        expect(cancelled).toMatchObject({
          status: 'cancelled',
          commandId: originalId,
          monthsCompleted: cancelAfter,
          monthsRequested: months1,
          revision: cancelAfter,
        });
        first.close();

        const second = serviceOn(factory, dbName);
        try {
          const loaded = await second.load(created.worldId);
          expect(loaded.revision).toBe(cancelAfter);
          expect(loaded.clock.monthIndex).toBe(cancelAfter);
          const rawBefore = await readStoreRecords(factory, dbName, 'm5Worlds');

          const changedMonths = months2 !== months1 ? months2 : (months1 % 4) + 1;
          await expectRejectedAdvanceReuse({
            service: second,
            factory,
            dbName,
            rawBefore,
            commandId: originalId,
            actorId: controlledId,
            expectedRevision: cancelAfter,
            monthIndex: cancelAfter,
            months: changedMonths,
            interruptionPolicy: policy1,
          });
          coverage.reusedMonths += 1;

          const changedPolicy = policy2 !== policy1
            ? policy2
            : (policy1 === 'none' ? 'important-events' : 'none');
          await expectRejectedAdvanceReuse({
            service: second,
            factory,
            dbName,
            rawBefore,
            commandId: originalId,
            actorId: controlledId,
            expectedRevision: cancelAfter,
            monthIndex: cancelAfter,
            months: months1,
            interruptionPolicy: changedPolicy,
          });
          coverage.reusedInterruptionPolicy += 1;

          await expectRejectedAdvanceReuse({
            service: second,
            factory,
            dbName,
            rawBefore,
            commandId: originalId,
            actorId: otherActorId,
            expectedRevision: cancelAfter,
            monthIndex: cancelAfter,
            months: months1,
            interruptionPolicy: policy1,
          });
          coverage.reusedActor += 1;

          const generatedActorId = actor2Other ? otherActorId : controlledId;
          const generatedIdentical = months2 === months1 && policy2 === policy1 && !actor2Other;
          if (!generatedIdentical) {
            await expectRejectedAdvanceReuse({
              service: second,
              factory,
              dbName,
              rawBefore,
              commandId: originalId,
              actorId: generatedActorId,
              expectedRevision: cancelAfter,
              monthIndex: cancelAfter,
              months: months2,
              interruptionPolicy: policy2,
            });
          }
          const resumeMonths = generatedIdentical ? months2 : months1;
          const resumePolicy = generatedIdentical ? policy2 : policy1;
          const resumeProgress: M5AdvanceProgress[] = [];
          const resumed = await second.advance(
            advanceCommand(controlledId, cancelAfter, originalId, resumeMonths, resumePolicy),
            (entry) => { resumeProgress.push(entry); },
          );
          expect(resumed.status).toBe('applied');
          if (resumed.status !== 'applied') throw new Error(`expected resumed advance applied, got ${resumed.status}`);
          expect(resumed.commandId).toBe(originalId);
          expect(resumed.revision).toBe(months1);
          expect(resumeProgress).toEqual(Array.from({ length: months1 - cancelAfter }, (_, index) => ({
            completedMonths: cancelAfter + index + 1,
            totalMonths: months1,
            revision: cancelAfter + index + 1,
            monthIndex: cancelAfter + index + 1,
          })));
          const afterResume = queryValue(await second.query({ kind: 'world_summary' }), 'world_summary');
          expect(afterResume.revision).toBe(months1);
          expect(afterResume.monthIndex).toBe(months1);
          coverage.resumedSamePayload += 1;
        } finally {
          second.close();
        }
      },
    ), { seed: 32, numRuns: 2 });
    expect(coverage.resumedSamePayload).toBeGreaterThan(0);
    expect(coverage.reusedMonths).toBeGreaterThan(0);
    expect(coverage.reusedInterruptionPolicy).toBeGreaterThan(0);
    expect(coverage.reusedActor).toBeGreaterThan(0);
  });

  it('serializes concurrent mutations so stale revision and duplicate command semantics survive the queue', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-queue';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m5-service-queue');
    const controlledId = created.politics.controlledCharacterId!;

    const [first, second] = await Promise.all([
      service.execute(sandboxCommand(controlledId, 0, 'cmd-queue-a', 2_500)),
      service.execute(sandboxCommand(controlledId, 0, 'cmd-queue-b', 4_000)),
    ]);
    expect(first).toMatchObject({ status: 'applied', commandId: 'cmd-queue-a', revision: 1, duplicate: false });
    expect(second).toEqual({
      status: 'rejected',
      commandId: 'cmd-queue-b',
      revision: 1,
      code: 'STALE_REVISION',
      message: 'Expected revision 0 but the world is at 1',
    });

    const duplicate = await service.execute(sandboxCommand(controlledId, 0, 'cmd-queue-a', 2_500));
    expect(duplicate).toMatchObject({ status: 'duplicate', commandId: 'cmd-queue-a', revision: 1, duplicate: true });
    const reused = await service.execute(sandboxCommand(controlledId, 0, 'cmd-queue-a', 4_000));
    expect(reused).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-queue-a',
      revision: 1,
      code: 'COMMAND_ID_REUSED',
    });
    const unchanged = await service.execute(sandboxCommand(controlledId, 1, 'cmd-queue-c', 2_500));
    expect(unchanged).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-queue-c',
      revision: 1,
      code: 'SANDBOX_SETTING_UNCHANGED',
    });

    const summary = queryValue(await service.query({ kind: 'world_summary' }), 'world_summary');
    expect(summary.revision).toBe(1);
    expect(summary.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 2_500 });
    await expectServiceError(service.handle({ type: 'not-an-operation' } as never), 'INVALID_REQUEST');
    expect(queryValue(await service.query({ kind: 'world_summary' }), 'world_summary')).toEqual(summary);
    const observer = openM5SaveStore({ indexedDB: factory, dbName });
    const stored = await observer.loadM5(created.worldId, REGISTRY);
    expect(stored.status).toBe('loaded');
    if (stored.status === 'loaded') {
      expect(stored.state.revision).toBe(1);
      expect(stored.state.sandbox.lifespanScaleBp).toBe(2_500);
    }
    service.close();
    observer.close();
  });

  it('lists stored worlds, reopens them through a new service instance and isolates separate worlds', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-list';
    const service = serviceOn(factory, dbName);
    const first = await service.create('m5-service-world-a');
    const second = await service.create('m5-service-world-b');
    const controlledA = first.politics.controlledCharacterId!;

    const listedBefore = await service.listStored();
    expect(listedBefore.map((item) => item.worldId).sort(compareStableIds))
      .toEqual([first.worldId, second.worldId].sort(compareStableIds));
    expect(listedBefore.every((item) => item.compatibility === 'current')).toBe(true);

    const advanced = await service.load(first.worldId).then(() =>
      service.advance(advanceCommand(controlledA, first.revision, 'cmd-advance-world-a', 1)));
    expect(advanced.status).toBe('applied');

    const reopenedService = serviceOn(factory, dbName);
    const reopenedA = await reopenedService.load(first.worldId);
    const reopenedB = await reopenedService.load(second.worldId);
    expect(reopenedA.clock.monthIndex).toBe(1);
    expect(reopenedA.revision).toBe(1);
    expect(reopenedB.clock.monthIndex).toBe(0);
    expect(reopenedB.revision).toBe(0);
    const listedAfter = await reopenedService.listStored();
    expect(listedAfter.find((item) => item.worldId === first.worldId)?.revision).toBe(1);
    expect(listedAfter.find((item) => item.worldId === second.worldId)?.revision).toBe(0);

    service.close();
    reopenedService.close();
  });

  it('migrates a stored M4 world through the service, preserves the source store and commits the M5 target', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const m4Registry = createM4Registry();
    const source = createM4World({ seed: 'm5-service-m4-source', registry: m4Registry });
    const m4Store = openM4SaveStore({ indexedDB: factory });
    await m4Store.save(source, source.events, m4Registry, { expectedPreviousRevision: null });
    m4Store.close();
    const sourceBefore = await readStoreRecords(factory, 'shinobi-chronicles-m4', 'm4Worlds');

    const service = serviceOn(factory, 'm5-service-m4-target');
    const migrated = await service.migrateStored(source.worldId);
    assertValidState(migrated);
    expect(migrated.worldId).not.toBe(source.worldId);
    expect(migrated.origin.slice('migrated:'.length)).toMatch(/^[0-9a-f]{64}$/);
    expect(migrated.politics.clans).toHaveLength(2);
    expect(migrated.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 10_000 });
    expect(await readStoreRecords(factory, 'shinobi-chronicles-m4', 'm4Worlds')).toEqual(sourceBefore);

    const summary = queryValue(await service.query({ kind: 'world_summary' }), 'world_summary');
    expect(summary.worldId).toBe(migrated.worldId);
    expect(summary.contentCounts.namedNpcs).toBe(migrated.characters.filter((c) => c.status === 'living').length);
    const stored = await serviceOn(factory, 'm5-service-m4-target').load(migrated.worldId);
    expect(hashCanonical(stored)).toBe(hashCanonical(migrated));

    const again = await service.migrateStored(source.worldId);
    expect(again.worldId).toBe(migrated.worldId);
    expect(hashCanonical(again)).toBe(hashCanonical(migrated));
    expect(await readStoreRecords(factory, 'shinobi-chronicles-m4', 'm4Worlds')).toEqual(sourceBefore);
    service.close();
  });

  it('migrates a stored older M3 world through the service and preserves the source store', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const m3Registry = createM3MapRegistry();
    const source = createM3World({ seed: 'm5-service-m3-source', registry: m3Registry });
    const m3Store = openM3SaveStore({ indexedDB: factory });
    await m3Store.save(source, source.events, m3Registry, { expectedPreviousRevision: null });
    m3Store.close();
    const sourceBefore = {
      worlds: await readStoreRecords(factory, 'shinobi-chronicles', 'worlds'),
      archives: await readStoreRecords(factory, 'shinobi-chronicles', 'objectiveArchives'),
      events: await readStoreRecords(factory, 'shinobi-chronicles', 'objectiveEvents'),
    };

    const service = serviceOn(factory, 'm5-service-m3-target');
    const migrated = await service.migrateStored(source.worldId);
    assertValidState(migrated);
    expect(migrated.worldId).not.toBe(source.worldId);
    expect(migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(migrated.politics.clans).toHaveLength(2);
    expect(migrated.origin.slice('migrated:'.length)).toMatch(/^[0-9a-f]{64}$/);
    expect({
      worlds: await readStoreRecords(factory, 'shinobi-chronicles', 'worlds'),
      archives: await readStoreRecords(factory, 'shinobi-chronicles', 'objectiveArchives'),
      events: await readStoreRecords(factory, 'shinobi-chronicles', 'objectiveEvents'),
    }).toEqual(sourceBefore);
    service.close();
  });

  it('migrates portable M4/M3 archives and an M0 fixture through importPortable while rejecting corrupt input', { timeout: 60_000 }, async () => {
    const m4Factory = new IDBFactory();
    const m4Registry = createM4Registry();
    const m4Source = createM4World({ seed: 'm5-service-m4-portable', registry: m4Registry });
    const m4Store = openM4SaveStore({ indexedDB: m4Factory });
    await m4Store.save(m4Source, m4Source.events, m4Registry, { expectedPreviousRevision: null });
    const m4Text = await m4Store.exportPortableArchive(m4Source.worldId, m4Registry, 123);
    m4Store.close();

    const m4Service = serviceOn(new IDBFactory(), 'm5-service-m4-portable-target');
    const m4Migrated = await m4Service.importPortable(m4Text);
    assertValidState(m4Migrated);
    expect(m4Migrated.worldId).not.toBe(m4Source.worldId);
    expect(m4Migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(m4Migrated.politics.clans).toHaveLength(2);
    const m4Again = await m4Service.importPortable(m4Text);
    expect(hashCanonical(m4Again)).toBe(hashCanonical(m4Migrated));

    const m3Factory = new IDBFactory();
    const m3Registry = createM3MapRegistry();
    const m3Source = createM3World({ seed: 'm5-service-m3-portable', registry: m3Registry });
    const m3Store = openM3SaveStore({ indexedDB: m3Factory });
    await m3Store.save(m3Source, m3Source.events, m3Registry, { expectedPreviousRevision: null });
    const m3Text = await m3Store.exportPortableArchive(m3Source.worldId, m3Registry, 123);
    m3Store.close();

    const m3Service = serviceOn(new IDBFactory(), 'm5-service-m3-portable-target');
    const m3Migrated = await m3Service.importPortable(m3Text);
    assertValidState(m3Migrated);
    expect(m3Migrated.worldId).not.toBe(m3Source.worldId);
    expect(m3Migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(m3Migrated.politics.clans).toHaveLength(2);

    const m2State = createWorld({ seed: 'm5-service-m2-portable', registry: createM1Registry() });
    const m2Text = serializePortableArchive(createPortableArchive(m2State, 123, m2State.events));
    const m2Service = serviceOn(new IDBFactory(), 'm5-service-m2-portable-target');
    const m2Migrated = await m2Service.importPortable(m2Text);
    assertValidState(m2Migrated);
    expect(m2Migrated.worldId).not.toBe(m2State.worldId);
    expect(m2Migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(m2Migrated.politics.clans).toHaveLength(2);

    const m1Raw = readFileSync(new URL('../fixtures/m1-v2-save.json', import.meta.url), 'utf8');
    const m1Service = serviceOn(new IDBFactory(), 'm5-service-m1-portable-target');
    await expectServiceError(m1Service.importPortable(m1Raw), 'IMPORT_INVALID_STATE');
    expect(await m1Service.listStored()).toEqual([]);

    const m0Raw = readFileSync(new URL('../fixtures/m0-v1-save.json', import.meta.url), 'utf8');
    const m0Service = serviceOn(new IDBFactory(), 'm5-service-m0-portable-target');
    const m0Migrated = await m0Service.importPortable(m0Raw);
    assertValidState(m0Migrated);
    expect(m0Migrated.schemaVersion).toBe(7);
    expect(m0Migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    const before = await m0Service.listStored();
    await expectServiceError(m0Service.importPortable('{not json'), 'IMPORT_INVALID_JSON');
    expect(await m0Service.listStored()).toEqual(before);
    const summary = queryValue(await m0Service.query({ kind: 'world_summary' }), 'world_summary');
    expect(summary.worldId).toBe(m0Migrated.worldId);

    m4Service.close();
    m3Service.close();
    m2Service.close();
    m1Service.close();
    m0Service.close();
  });

  it('imports a valid M1 portable archive through the service after rebinding it to the production manifest', { timeout: 60_000 }, async () => {
    const raw = JSON.parse(readFileSync(new URL('../fixtures/m1-v2-save.json', import.meta.url), 'utf8')) as {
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

    const m1Service = serviceOn(new IDBFactory(), 'm5-service-m1-valid-target');
    const migrated = await m1Service.importPortable(JSON.stringify(archive));
    assertValidState(migrated);
    expect(migrated.schemaVersion).toBe(7);
    expect(migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(migrated.politics.clans).toHaveLength(2);
    const listed = await m1Service.listStored();
    expect(listed.find((item) => item.worldId === migrated.worldId)?.compatibility).toBe('current');
    const loaded = await m1Service.load(migrated.worldId);
    expect(hashCanonical(loaded)).toBe(hashCanonical(migrated));
    m1Service.close();
  });

  it('refuses an export above the exact 8 MiB boundary with EXPORT_TOO_LARGE and leaves stored state untouched', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-export-limit';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m5-service-export-limit');
    const store = openM5SaveStore({ indexedDB: factory, dbName });
    const loaded = await store.loadM5(created.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') throw new Error('expected stored world');
    const oversized = structuredClone(loaded.state);
    const traits: Record<string, [number, number]> = {};
    for (let index = 0; index < 130_000; index += 1) {
      traits[`trait_${String(index).padStart(6, '0')}_${'x'.repeat(40)}`] = [1_000, 2_000];
    }
    oversized.characters[0]!.heritableTraits = traits;
    expect(new TextEncoder().encode(JSON.stringify(oversized)).byteLength).toBeGreaterThan(MAX_ARCHIVE_BYTES);
    await store.save(oversized, loaded.history.events, REGISTRY, { expectedPreviousRevision: loaded.state.revision });
    const headBefore = await readStoreRecords(factory, dbName, 'm5Worlds');

    await expectServiceError(service.exportPortable(created.worldId), 'EXPORT_TOO_LARGE');
    expect(await readStoreRecords(factory, dbName, 'm5Worlds')).toEqual(headBefore);
    const after = await store.loadM5(created.worldId, REGISTRY);
    expect(after.status).toBe('loaded');
    if (after.status === 'loaded') {
      expect(hashCanonical(after.state)).toBe(hashCanonical(oversized));
      expect(after.state.revision).toBe(created.revision);
    }
    service.close();
    store.close();
  });

  it('returns contract-shaped interrupted advance results with pause reasons after committing the paused month', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-interrupted';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m5-service-interrupted');
    const controlledId = created.politics.controlledCharacterId!;
    const sandbox = await service.execute(sandboxCommand(controlledId, 0, 'cmd-interrupt-sandbox', 1_000));
    expect(sandbox.status).toBe('applied');
    if (sandbox.status !== 'applied') throw new Error('sandbox command rejected');

    const store = openM5SaveStore({ indexedDB: factory, dbName });
    const loaded = await store.loadM5(created.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') throw new Error('expected stored world');
    const staged = structuredClone(loaded.state);
    forceMortality(staged, [controlledId]);
    await store.save(staged, loaded.history.events, REGISTRY, { expectedPreviousRevision: loaded.state.revision });
    const reloaded = await service.load(created.worldId);
    expect(reloaded.revision).toBe(staged.revision);

    const progress: M5AdvanceProgress[] = [];
    const interrupted = await service.advance(
      advanceCommand(controlledId, reloaded.revision, 'cmd-interrupt-advance', 3, 'important-events'),
      (entry) => { progress.push(entry); },
    );
    expect(interrupted.status).toBe('interrupted');
    if (interrupted.status !== 'interrupted') throw new Error('expected interrupted advance');
    expect(interrupted.commandId).toBe('cmd-interrupt-advance');
    expect(interrupted.duplicate).toBe(false);
    expect(interrupted.pauseReason).toBe('CONTROLLED_CHARACTER_DIED');
    expect(interrupted.eventId).toMatch(/^evt_[0-9a-z]{6,32}$/);
    const death = (interrupted.events as unknown as M5ArchiveEvent[])
      .find((event) => event.id === interrupted.eventId);
    expect(death?.type).toBe('character_died');
    expect((death?.payload as { characterId?: string } | undefined)?.characterId).toBe(controlledId);
    expect(progress).toHaveLength(1);
    expect(progress[0]!.monthIndex).toBe(reloaded.clock.monthIndex + 1);

    const summary = queryValue(await service.query({ kind: 'world_summary' }), 'world_summary');
    expect(summary.monthIndex).toBe(reloaded.clock.monthIndex + 1);
    expect(summary.revision).toBe(interrupted.revision);
    const persisted = await store.loadM5(created.worldId, REGISTRY);
    expect(persisted.status).toBe('loaded');
    if (persisted.status === 'loaded') {
      expect(persisted.state.clock.monthIndex).toBe(reloaded.clock.monthIndex + 1);
      expect(persisted.state.revision).toBe(interrupted.revision);
      expect(persisted.state.politics.controlledCharacterId).not.toBe(controlledId);
    }
    service.close();
    store.close();
  });

  it('serves frozen query shapes for summary, roster, inspector, clans, recent events and archive history', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-queries';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m5-service-queries');
    const controlledId = created.politics.controlledCharacterId!;

    const summary = queryValue(await service.query({ kind: 'world_summary' }), 'world_summary') as M5WorldSummary;
    expect(summary).toMatchObject({
      worldId: created.worldId,
      seed: 'm5-service-queries',
      revision: 0,
      monthIndex: 0,
      calendar: { year: 1, month: 1 },
      controlledCharacterId: controlledId,
      contentCounts: {
        namedNpcs: 72,
        clans: 4,
        settlements: 6,
        bloodlines: CONTENT.counts.bloodlines,
        techniques: CONTENT.counts.techniques,
        professions: CONTENT.counts.professions,
      },
      sandbox: { settingsVersion: 1, lifespanScaleBp: 10_000 },
      origin: 'new',
    });
    expect(summary.controlledCharacter?.characterId).toBe(controlledId);
    expect(summary.controlledCharacter?.controlled).toBe(true);
    expect(summary.archive.rollingWindowEventCount).toBe(created.events.length);

    const roster = queryValue(await service.query({ kind: 'character_roster' }), 'character_roster') as M5CharacterRoster;
    expect(roster.characters).toHaveLength(72);
    expect(roster.controlledCharacterId).toBe(controlledId);
    const controlledEntry = roster.characters.find((entry) => entry.characterId === controlledId)!;
    expect(controlledEntry).toMatchObject({
      characterId: controlledId,
      status: 'living',
      controlled: true,
      isClanLeader: true,
    });
    expect(controlledEntry.clanId).not.toBeNull();
    expect(controlledEntry.clanLeaderOf).toContain(controlledEntry.clanId);
    expect(controlledEntry.health.vitality).toBeGreaterThan(0);
    expect(controlledEntry.activity).toBeNull();
    expect(roster.characters.some((entry) => entry.professionId !== null)).toBe(true);
    expect(roster.characters.some((entry) => entry.bloodlineId !== null)).toBe(true);
    expect(roster.characters.every((entry) => entry.health.vitality >= 0 && entry.health.energy >= 0)).toBe(true);

    const inspector = queryValue(
      await service.query({ kind: 'character_inspector', payload: { characterId: controlledId } }),
      'character_inspector',
    ) as M5CharacterInspector;
    expect(inspector.characterId).toBe(controlledId);
    expect(inspector.values.aptitudeBP).toBe(controlledEntry ? created.characters.find((c) => c.characterId === controlledId)!.aptitudeBP : -1);
    expect(Object.keys(inspector.values.attributes).length).toBeGreaterThan(0);
    expect(Object.keys(inspector.values.skills).length).toBeGreaterThan(0);
    expect(inspector.goals.length).toBeGreaterThanOrEqual(2);
    expect(inspector.goals.length).toBeLessThanOrEqual(8);
    expect(inspector.relationships.every((edge) => edge.fromId === controlledId || edge.toId === controlledId)).toBe(true);
    expect(Array.isArray(inspector.mentorLinks.teacherOf)).toBe(true);
    expect(Array.isArray(inspector.mentorLinks.learnerOf)).toBe(true);
    expect(Array.isArray(inspector.completedTeachings.taught)).toBe(true);
    expect(Array.isArray(inspector.completedTeachings.learned)).toBe(true);
    expect(inspector.techniques).toHaveLength(CONTENT.counts.techniques);
    expect(inspector.techniques.every((entry) => typeof entry.masteryXp === 'number' && entry.skillId.length > 0)).toBe(true);
    expect(inspector.succession.controlled).toBe(true);
    expect(inspector.succession.clanLeaderOf).toEqual(controlledEntry.clanLeaderOf);
    expect(Array.isArray(inspector.succession.children)).toBe(true);

    const missing = queryValue(
      await service.query({ kind: 'character_inspector', payload: { characterId: 'not_a_character' } }),
      'character_inspector',
    );
    expect(missing).toEqual({ error: 'CHARACTER_NOT_FOUND', characterId: 'not_a_character' });

    const clans = queryValue(await service.query({ kind: 'clan_view' }), 'clan_view') as M5ClanView;
    expect(clans.clans).toHaveLength(4);
    for (const clan of clans.clans) {
      expect(clan.leaderCharacterId).not.toBeNull();
      expect(clan.members).toHaveLength(18);
      expect(clan.activeMemberCount).toBe(18);
      expect(clan.livingActiveMemberCount).toBe(18);
      const leader = clan.members.find((member) => member.characterId === clan.leaderCharacterId);
      expect(leader?.isLeader).toBe(true);
      expect(clan.members.every((member) => member.membershipStatus === 'active')).toBe(true);
    }

    const recent = queryValue(
      await service.query({ kind: 'recent_events', payload: { limit: 5 } }),
      'recent_events',
    ) as M5ArchiveEvent[];
    expect(recent).toHaveLength(5);
    expect(recent.map((event) => event.sequence)).toEqual(
      created.events.slice(-5).map((event) => event.sequence),
    );

    const firstPage = queryValue(
      await service.query({
        kind: 'archive_history',
        payload: { pageIndex: 0, pageSize: 10, filters: { types: ['character_initialized'] } },
      }),
      'archive_history',
    ) as M5ArchiveHistoryPage;
    const expectedInitialized = created.events.filter((event) => event.type === 'character_initialized').length;
    expect(firstPage.totalArchiveEvents).toBe(created.events.length);
    expect(firstPage.matchedEventCount).toBe(expectedInitialized);
    expect(firstPage.events).toHaveLength(10);
    expect(firstPage.events.every((event) => event.type === 'character_initialized')).toBe(true);
    expect(firstPage.hasPrevious).toBe(false);
    expect(firstPage.hasNext).toBe(true);

    const lastPageIndex = Math.ceil(expectedInitialized / 10) - 1;
    const lastPage = queryValue(
      await service.query({
        kind: 'archive_history',
        payload: { pageIndex: lastPageIndex, pageSize: 10, filters: { types: ['character_initialized'] } },
      }),
      'archive_history',
    ) as M5ArchiveHistoryPage;
    expect(lastPage.events).toHaveLength(expectedInitialized - lastPageIndex * 10);
    expect(lastPage.hasNext).toBe(false);
    expect(lastPage.hasPrevious).toBe(lastPageIndex > 0);

    const participantPage = queryValue(
      await service.query({
        kind: 'archive_history',
        payload: { pageIndex: 0, pageSize: 50, filters: { participantId: controlledId, monthFrom: 0, monthTo: 0 } },
      }),
      'archive_history',
    ) as M5ArchiveHistoryPage;
    expect(participantPage.matchedEventCount).toBeGreaterThan(0);
    expect(participantPage.events.every((event) =>
      ('participants' in event
        && event.participants.some((participant) =>
          typeof participant === 'string' ? participant === controlledId : participant.id === controlledId)))).toBe(true);
    expect(participantPage.events.every((event) => event.monthIndex === 0)).toBe(true);

    const outOfRange = queryValue(
      await service.query({
        kind: 'archive_history',
        payload: { pageIndex: 0, pageSize: 10, filters: { monthFrom: 50, monthTo: 60 } },
      }),
      'archive_history',
    ) as M5ArchiveHistoryPage;
    expect(outOfRange.matchedEventCount).toBe(0);
    expect(outOfRange.events).toEqual([]);

    await expectServiceError(
      service.query({ kind: 'recent_events', payload: { limit: 0 } } as unknown as M5EngineQuery),
      'INVALID_QUERY',
    );
    await expectServiceError(
      service.query({ kind: 'recent_events', payload: { limit: 201 } } as unknown as M5EngineQuery),
      'INVALID_QUERY',
    );
    await expectServiceError(
      service.query({ kind: 'archive_history', payload: { pageIndex: 0, pageSize: 201 } } as unknown as M5EngineQuery),
      'INVALID_QUERY',
    );
    await expectServiceError(
      service.query({
        kind: 'archive_history',
        payload: { pageIndex: 0, pageSize: 10, filters: { monthFrom: 5, monthTo: 2 } },
      } as unknown as M5EngineQuery),
      'INVALID_QUERY',
    );

    const afterSandbox = await service.execute(sandboxCommand(controlledId, 0, 'cmd-query-sandbox', 2_500));
    expect(afterSandbox.status).toBe('applied');
    const updated = queryValue(await service.query({ kind: 'world_summary' }), 'world_summary') as M5WorldSummary;
    expect(updated.revision).toBe(1);
    expect(updated.sandbox.lifespanScaleBp).toBe(2_500);
    service.close();
  });

  it('builds character biographies and archive pages from the complete validated archive beyond the rolling window', { timeout: 300_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-archive';
    let state = createM5World({ seed: 'm5-service-archive', registry: REGISTRY });
    const controlledId = state.politics.controlledCharacterId!;
    const completeHistory: M5ArchiveEvent[] = [...state.events];
    for (let month = 0; month < 12; month += 1) {
      const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
      if (outcome.result.status !== 'applied') {
        throw new Error(`fixture month rejected: ${outcome.result.status}`);
      }
      state = outcome.state;
      completeHistory.push(...(outcome.result.events as unknown as M5ArchiveEvent[]));
    }
    const observer = openM5SaveStore({ indexedDB: factory, dbName });
    await observer.save(state, completeHistory, REGISTRY, { expectedPreviousRevision: null });
    observer.close();

    const service = serviceOn(factory, dbName);
    const loaded = await service.load(state.worldId);
    expect(loaded.clock.monthIndex).toBe(12);
    const savedAgain = await service.save();
    expect(savedAgain.revision).toBe(state.revision);
    expect(completeHistory.length).toBeGreaterThan(state.events.length);
    expect(state.events.length).toBe(1_850);
    const firstRetainedSequence = state.events[0]!.sequence;

    const page = queryValue(
      await service.query({ kind: 'archive_history', payload: { pageIndex: 0, pageSize: 200 } }),
      'archive_history',
    ) as M5ArchiveHistoryPage;
    expect(page.totalArchiveEvents).toBe(completeHistory.length);
    expect(page.headSequence).toBe(state.eventSequence);
    expect(page.events).toHaveLength(200);
    expect(page.events[0]!.sequence).toBe(completeHistory[0]!.sequence);

    const biography = queryValue(
      await service.query({ kind: 'character_biography', payload: { characterId: controlledId, limit: 5 } }),
      'character_biography',
    ) as M5CharacterBiography;
    expect(biography.characterId).toBe(controlledId);
    expect(biography.archive.completeHistoryEventCount).toBe(completeHistory.length);
    expect(biography.archive.rollingWindowEventCount).toBe(state.events.length);
    expect(biography.archiveEventCount).toBeGreaterThan(0);
    expect(biography.archive.eventCountOutsideRollingWindow).toBeGreaterThan(0);
    expect(biography.firstEventSequence).not.toBeNull();
    expect(biography.firstEventSequence!).toBeLessThan(firstRetainedSequence);
    expect(biography.recentEvents).toHaveLength(Math.min(5, biography.archiveEventCount));
    expect(biography.recentEvents.map((event) => event.sequence))
      .toEqual([...biography.recentEvents.map((event) => event.sequence)].sort((a, b) => a - b));
    expect(Object.values(biography.eventCountsByType).reduce((sum, count) => sum + count, 0))
      .toBe(biography.archiveEventCount);
    expect(biography.status).toBe('living');
    expect(biography.clanId).not.toBeNull();
    expect(biography.clanLeaderOf).toContain(biography.clanId);

    const missing = queryValue(
      await service.query({ kind: 'character_biography', payload: { characterId: 'not_a_character' } }),
      'character_biography',
    );
    expect(missing).toEqual({ error: 'CHARACTER_NOT_FOUND', characterId: 'not_a_character' });
    await expectServiceError(
      service.query({ kind: 'character_biography', payload: { characterId: controlledId, limit: 201 } } as unknown as M5EngineQuery),
      'INVALID_QUERY',
    );
    service.close();
  });

  it('exposes ordered eligible successors including completed-teaching disciples and controls the chosen heir after death', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-service-succession-inspector';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m5-service-succession-inspector');
    const controlledId = created.politics.controlledCharacterId!;
    const sandbox = await service.execute(sandboxCommand(controlledId, created.revision, 'cmd-insp-sandbox', 1_000));
    expect(sandbox.status).toBe('applied');
    if (sandbox.status !== 'applied') throw new Error('sandbox command rejected');
    const birth = await service.execute({
      commandId: 'cmd-insp-birth',
      actorId: controlledId,
      expectedRevision: sandbox.revision,
      kind: 'create_birth',
      payload: {
        templateId: 'shinobi-m5:character-01',
        locationId: 'shinobi-m1:location-hidden-leaf',
        biologicalParentIds: [controlledId],
        socialParentIds: [],
      },
    });
    expect(birth.status).toBe('applied');
    if (birth.status !== 'applied') throw new Error('birth command rejected');
    const bornEvent = birth.events.find((event) => event.type === 'character_born');
    const childId = (bornEvent?.payload as { readonly characterId?: string } | undefined)?.characterId;
    expect(typeof childId).toBe('string');
    if (typeof childId !== 'string') return;

    const teacher = created.characters.find((character) => String(character.characterId) === controlledId)!;
    const teachingPair = created.characters
      .filter((character) => character.status === 'living'
        && String(character.characterId) !== controlledId
        && String(character.characterId) !== childId
        && character.locationId === teacher.locationId
        && character.activeActivityId === null
        && character.skills.taijutsu !== undefined
        && character.goalIds.some((goalId) => {
          const goal = created.goals.find((candidate) => candidate.goalId === goalId);
          return goal?.kind === 'improve_skill' && goal.targetId === 'taijutsu' && goal.status === 'open';
        }))
      .map((character) => String(character.characterId))
      .sort(compareStableIds);
    const discipleId = teachingPair[0]!;
    const socialId = created.characters
      .filter((character) => character.status === 'living'
        && String(character.characterId) !== controlledId
        && String(character.characterId) !== childId
        && String(character.characterId) !== discipleId)
      .map((character) => String(character.characterId))
      .sort(compareStableIds)[0]!;

    const store = openM5SaveStore({ indexedDB: factory, dbName });
    const loaded = await store.loadM5(created.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;
    const staged = structuredClone(loaded.state);
    const stagedTeacher = staged.characters.find((character) => String(character.characterId) === controlledId)!;
    stagedTeacher.skills.taijutsu = { xp: 150 };
    const stagedLearner = staged.characters.find((character) => String(character.characterId) === discipleId)!;
    for (const goalId of stagedLearner.goalIds) {
      const goal = staged.goals.find((candidate) => candidate.goalId === goalId);
      if (goal?.kind !== 'improve_skill' || goal.targetId !== 'taijutsu' || goal.status !== 'open') continue;
      goal.cycleStartXp = stagedLearner.skills.taijutsu!.xp;
      goal.targetXP = 1;
      goal.progress = 0;
    }
    await store.save(staged, loaded.history.events, REGISTRY, { expectedPreviousRevision: loaded.state.revision });
    const prepared = await service.load(created.worldId);
    const started = await service.execute({
      commandId: 'cmd-insp-teach',
      actorId: controlledId,
      expectedRevision: prepared.revision,
      kind: 'start_teaching',
      payload: { teacherId: controlledId, learnerId: discipleId, skillId: 'taijutsu' },
    });
    expect(started.status).toBe('applied');
    if (started.status !== 'applied') throw new Error('start_teaching rejected');
    const taught = await service.advance(advanceCommand(controlledId, started.revision, 'cmd-insp-teach-advance', 1, 'none'));
    expect(taught.status).toBe('applied');
    if (taught.status !== 'applied') throw new Error('teaching advance rejected');
    expect((taught.events as unknown as M5ArchiveEvent[]).some((event) => event.type === 'education_completed')).toBe(true);

    const afterTeachStore = openM5SaveStore({ indexedDB: factory, dbName });
    const afterTeach = await afterTeachStore.loadM5(created.worldId, REGISTRY);
    expect(afterTeach.status).toBe('loaded');
    if (afterTeach.status !== 'loaded') return;
    const successorStaged = structuredClone(afterTeach.state);
    const completed = successorStaged.completedTeachings.find((record) =>
      String(record.teacherId) === controlledId && String(record.learnerId) === discipleId);
    expect(completed).toBeDefined();
    successorStaged.mentorLinks = successorStaged.mentorLinks.filter((link) =>
      !(String(link.teacherId) === controlledId && String(link.learnerId) === discipleId));
    successorStaged.parentage.push({
      childId: socialId as never,
      biologicalParentIds: [],
      socialParentIds: [controlledId as never],
      establishedMonthIndex: 0,
    });
    await afterTeachStore.save(successorStaged, afterTeach.history.events, REGISTRY, {
      expectedPreviousRevision: afterTeach.state.revision,
    });
    afterTeachStore.close();
    await service.load(created.worldId);

    const inspector = queryValue(
      await service.query({ kind: 'character_inspector', payload: { characterId: controlledId } }),
      'character_inspector',
    ) as M5CharacterInspector;
    expect(inspector.succession.successors).toEqual([
      { characterId: childId, tier: 'descendant', distance: 1, wouldInherit: true },
      { characterId: socialId, tier: 'social', distance: 1, wouldInherit: false },
      { characterId: discipleId, tier: 'disciple', distance: 0, wouldInherit: false },
    ]);
    expect(inspector.mentorLinks.teacherOf.some((link) => link.learnerId === discipleId)).toBe(false);
    expect(inspector.completedTeachings.taught.some((record) => record.learnerId === discipleId)).toBe(true);

    const deathStore = openM5SaveStore({ indexedDB: factory, dbName });
    const deathLoaded = await deathStore.loadM5(created.worldId, REGISTRY);
    expect(deathLoaded.status).toBe('loaded');
    if (deathLoaded.status !== 'loaded') return;
    const deathStaged = structuredClone(deathLoaded.state);
    forceMortality(deathStaged, [controlledId]);
    await deathStore.save(deathStaged, deathLoaded.history.events, REGISTRY, {
      expectedPreviousRevision: deathLoaded.state.revision,
    });
    deathStore.close();
    const deathReloaded = await service.load(created.worldId);
    const interrupted = await service.advance(advanceCommand(
      controlledId, deathReloaded.revision, 'cmd-insp-advance', 1, 'important-events',
    ));
    expect(interrupted.status).toBe('interrupted');
    if (interrupted.status !== 'interrupted') throw new Error('expected interrupted advance');
    expect(interrupted.pauseReason).toBe('CONTROLLED_CHARACTER_DIED');
    const deathEvents = interrupted.events as unknown as M5ArchiveEvent[];
    expect(deathEvents.find((event) => event.type === 'controlled_character_changed')?.payload).toMatchObject({
      previousCharacterId: controlledId,
      nextCharacterId: childId,
      reason: 'succession',
    });
    const summary = queryValue(await service.query({ kind: 'world_summary' }), 'world_summary');
    expect(summary.controlledCharacterId).toBe(childId);
    expect(summary.controlledCharacter?.characterId).toBe(childId);
    expect(summary.controlledCharacter?.controlled).toBe(true);
    const roster = queryValue(await service.query({ kind: 'character_roster' }), 'character_roster');
    expect(roster.controlledCharacterId).toBe(childId);
    expect(roster.characters.find((entry) => entry.characterId === childId)?.controlled).toBe(true);
    expect(roster.characters.find((entry) => entry.characterId === controlledId)?.controlled).toBe(false);
    service.close();
  });
});
