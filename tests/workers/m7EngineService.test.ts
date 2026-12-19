import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { MAX_ARCHIVE_BYTES } from '../../src/persistence/archive';
import { openM7SaveStore } from '../../src/persistence/m7Store';
import { M7_REJECTION_CODES } from '../../src/simulation/core/m7Commands';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { hashCanonical } from '../../src/simulation/core/hash';
import {
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
} from '../../src/simulation/core/m7Queries';
import { createM7WorldStateSchema } from '../../src/simulation/core/m7State';
import type { M7WorldState } from '../../src/simulation/core/m7Types';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { M7EngineService, M7ServiceError } from '../../src/workers/m7EngineService';
import type {
  M7AdvanceProgress,
  M7EngineQuery,
  M7NonAdvanceCommand,
  M7WorkerOperation,
} from '../../src/workers/m7Protocol';

const REGISTRY = createM7ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM7WorldStateSchema(PACK);
const S1 = 'shinobi-m3:settlement-s1';

function serviceOn(factory: IDBFactory, dbName = 'm7-service-test'): M7EngineService {
  return new M7EngineService({
    store: openM7SaveStore({ indexedDB: factory, dbName, now: () => 1_000 }),
    registry: REGISTRY,
  });
}

function assertValid(state: M7WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function fresh(seed: string): M7WorldState {
  return createM7World({ seed, registry: REGISTRY });
}

function staged(base: M7WorldState, mutate: (draft: M7WorldState) => void): M7WorldState {
  const draft = structuredClone(base) as M7WorldState;
  mutate(draft);
  assertValid(draft);
  return draft;
}

async function saveStaged(factory: IDBFactory, dbName: string, state: M7WorldState): Promise<M7WorldState> {
  const store = openM7SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
  await store.save(state, state.events, REGISTRY, { expectedPreviousRevision: null });
  store.close();
  return state;
}

async function expectServiceError(promise: Promise<unknown>, code: string): Promise<M7ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(M7ServiceError);
    expect((error as M7ServiceError).code).toBe(code);
    return error as M7ServiceError;
  }
  throw new Error(`expected M7ServiceError(${code}) but the promise resolved`);
}

function controlledId(state: M7WorldState): string {
  if (state.politics.controlledCharacterId === null) throw new Error('missing controlled character');
  return String(state.politics.controlledCharacterId);
}

function otherLivingId(state: M7WorldState, exclude: string): string {
  const found = state.characters.find((candidate) => candidate.status === 'living'
    && String(candidate.characterId) !== exclude);
  if (!found) throw new Error('no other living character');
  return String(found.characterId);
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

function exploreCommand(
  actorId: string,
  expectedRevision: number,
  commandId: string,
  ruinId: string,
): M7NonAdvanceCommand {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'explore_ruin',
    payload: { actingCharacterId: actorId, ruinId, approach: 'cautious' },
  } as unknown as M7NonAdvanceCommand;
}

describe('M7 engine worker service: create, queries and commands', () => {
  it('creates a fresh M7 world, lists it and serves the six read-only query shapes from the engine', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-service-queries';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m7-service-queries');
    assertValid(created);
    expect(created.engineVersion).toBe('0.9.0');
    expect(created.schemaVersion).toBe(9);
    expect(created.supernatural.ruins).toHaveLength(4);
    expect(created.supernatural.creatures).toHaveLength(4);

    expect(await service.listStored()).toEqual([{
      worldId: created.worldId,
      revision: 0,
      savedAtEpochMs: 1_000,
      compatibility: 'current',
    }]);
    const loaded = await service.load(created.worldId);
    expect(hashCanonical(loaded)).toBe(hashCanonical(created));

    const expectedRuins = listRuins(loaded);
    const expectedArtifacts = listArtifacts(loaded);
    const expectedBreakthroughs = listBreakthroughs(loaded);
    const expected: Record<M7EngineQuery['kind'], unknown> = {
      list_ruins: expectedRuins,
      list_artifacts: expectedArtifacts,
      list_creatures: listCreatures(loaded),
      list_pacts: listPacts(loaded),
      list_realms: listRealms(loaded),
      list_breakthroughs: expectedBreakthroughs,
    };
    const queries: readonly M7EngineQuery[] = [
      { kind: 'list_ruins' },
      { kind: 'list_artifacts' },
      { kind: 'list_creatures' },
      { kind: 'list_pacts' },
      { kind: 'list_realms' },
      { kind: 'list_breakthroughs' },
    ];
    for (const query of queries) {
      const { kind } = query;
      const viaHandle = await service.handle({ type: 'query', query });
      expect(viaHandle).toEqual({ kind, value: expected[kind] });
      const viaQuery = await service.query(query);
      expect(viaQuery).toEqual({ kind, value: expected[kind] });
    }
    expect(expectedRuins).toHaveLength(4);
    expect(expectedArtifacts.length).toBeGreaterThan(0);
    expect(expectedBreakthroughs.records).toEqual([]);
    expect(expectedBreakthroughs.escalations.length).toBeGreaterThan(0);

    await expectServiceError(service.query({ kind: 'list_nations' }), 'INVALID_QUERY');
    await expectServiceError(
      service.handle({ type: 'bogus' } as unknown as M7WorkerOperation),
      'INVALID_REQUEST',
    );
    service.close();

    const bare = serviceOn(new IDBFactory(), 'm7-service-noworld');
    await expectServiceError(bare.query({ kind: 'list_ruins' }), 'NO_WORLD');
    await expectServiceError(bare.execute(exploreCommand('character_000001', 0, 'cmd-bare', 'ruin_000001')), 'NO_WORLD');
    await expectServiceError(bare.handle({ type: 'command', command: exploreCommand('character_000001', 0, 'cmd-bare', 'ruin_000001') }), 'NO_WORLD');
    await expectServiceError(bare.save(), 'NO_WORLD');
    await expectServiceError(bare.handle({ type: 'query', query: { kind: 'list_ruins', extra: 1 } as unknown as M7EngineQuery }), 'INVALID_REQUEST');
    bare.close();
  });

  it('round-trips explore_ruin through the service with idempotent replay, stale revision rejection and error propagation for every M7 command kind', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-service-commands';
    const base = fresh('m7-service-commands');
    const actorId = controlledId(base);
    const ruin = base.supernatural.ruins[0]!;
    const world = await saveStaged(factory, dbName, staged(base, (draft) => {
      const actor = draft.characters.find((candidate) => String(candidate.characterId) === actorId);
      if (!actor) throw new Error('missing controlled character');
      actor.locationId = ruin.provinceId;
    }));

    const service = serviceOn(factory, dbName);
    await service.load(world.worldId);
    const applied = await service.execute(exploreCommand(actorId, 0, 'cmd-m7-explore-1', ruin.ruinId));
    expect(applied).toMatchObject({
      status: 'applied',
      commandId: 'cmd-m7-explore-1',
      revision: 1,
      duplicate: false,
    });
    if (applied.status !== 'applied') throw new Error('expected applied explore_ruin');
    expect(applied.events.length).toBeGreaterThanOrEqual(1);
    expect(applied.events.length).toBeLessThanOrEqual(3);
    expect(applied.events.some((event) => event.type === 'ruin_explored')).toBe(true);

    const afterApply = await service.load(world.worldId);
    expect(afterApply.revision).toBe(1);
    expect(hashCanonical(afterApply)).not.toBe(hashCanonical(world));
    const ruinsAfter = await service.query({ kind: 'list_ruins' });
    expect(ruinsAfter).toEqual({ kind: 'list_ruins', value: listRuins(afterApply) });

    const duplicate = await service.handle({
      type: 'command',
      command: exploreCommand(actorId, 0, 'cmd-m7-explore-1', ruin.ruinId),
    });
    expect(duplicate).toEqual({
      status: 'duplicate',
      commandId: 'cmd-m7-explore-1',
      revision: 1,
      duplicate: true,
    });

    const stale = await service.execute(exploreCommand(actorId, 0, 'cmd-m7-explore-stale', ruin.ruinId));
    expect(stale).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-m7-explore-stale',
      revision: 1,
      code: 'STALE_REVISION',
    });
    expect(hashCanonical(await service.load(world.worldId))).toBe(hashCanonical(afterApply));

    const unauthorized = await service.execute({
      commandId: 'cmd-m7-unauthorized',
      actorId: otherLivingId(afterApply, actorId),
      expectedRevision: 1,
      kind: 'explore_ruin',
      payload: { actingCharacterId: otherLivingId(afterApply, actorId), ruinId: ruin.ruinId, approach: 'cautious' },
    });
    expect(unauthorized).toMatchObject({ status: 'rejected', code: 'UNAUTHORIZED_ACTOR', revision: 1 });

    const malformed = await service.execute({
      commandId: 'cmd-m7-malformed',
      actorId,
      expectedRevision: 1,
      kind: 'explore_ruin',
      payload: { actingCharacterId: actorId, ruinId: ruin.ruinId, approach: 'reckless' },
    });
    expect(malformed).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND', revision: 1 });

    const recipientId = otherLivingId(afterApply, actorId);
    const rejections: readonly { readonly command: Record<string, unknown>; readonly expected?: string }[] = [
      {
        command: {
          commandId: 'cmd-m7-reject-explore',
          actorId,
          expectedRevision: 1,
          kind: 'explore_ruin',
          payload: { actingCharacterId: actorId, ruinId: 'ruin_999999', approach: 'cautious' },
        },
        expected: 'RUIN_NOT_FOUND',
      },
      {
        command: {
          commandId: 'cmd-m7-reject-confront',
          actorId,
          expectedRevision: 1,
          kind: 'confront_creature',
          payload: { actingCharacterId: actorId, creatureId: 'creature_999999', approach: 'drive_off' },
        },
        expected: 'CREATURE_NOT_FOUND',
      },
      {
        command: {
          commandId: 'cmd-m7-reject-offer',
          actorId,
          expectedRevision: 1,
          kind: 'offer_pact',
          payload: {
            actingCharacterId: actorId,
            kind: 'spirit_covenant',
            patronRef: { kind: 'ruin', id: 'ruin_999999' },
            settlementId: S1,
          },
        },
      },
      {
        command: {
          commandId: 'cmd-m7-reject-break',
          actorId,
          expectedRevision: 1,
          kind: 'break_pact',
          payload: { actingCharacterId: actorId, pactId: 'pact_999999' },
        },
        expected: 'PACT_NOT_FOUND',
      },
      {
        command: {
          commandId: 'cmd-m7-reject-transfer',
          actorId,
          expectedRevision: 1,
          kind: 'transfer_artifact',
          payload: { actingCharacterId: actorId, artifactId: 'artifact_999999', recipientCharacterId: recipientId },
        },
        expected: 'ARTIFACT_NOT_FOUND',
      },
      {
        command: {
          commandId: 'cmd-m7-reject-enter',
          actorId,
          expectedRevision: 1,
          kind: 'enter_realm',
          payload: { actingCharacterId: actorId, realmId: 'realm_999999' },
        },
        expected: 'REALM_NOT_FOUND',
      },
      {
        command: {
          commandId: 'cmd-m7-reject-leave',
          actorId,
          expectedRevision: 1,
          kind: 'leave_realm',
          payload: { actingCharacterId: actorId, realmId: 'realm_999999' },
        },
        expected: 'REALM_NOT_FOUND',
      },
    ];
    for (const entry of rejections) {
      const before = await service.load(world.worldId);
      const result = await service.execute(entry.command);
      expect(result).toMatchObject({
        status: 'rejected',
        commandId: String(entry.command.commandId),
        revision: before.revision,
      });
      if (result.status === 'rejected') {
        expect(M7_REJECTION_CODES).toContain(result.code);
        if (entry.expected !== undefined) expect(result.code).toBe(entry.expected);
        expect(typeof result.message).toBe('string');
      }
      const after = await service.load(world.worldId);
      expect(after.revision).toBe(before.revision);
      expect(hashCanonical(after)).toBe(hashCanonical(before));
    }
    service.close();
  });

  it('isolates stored worlds across create/load/listStored and reopens them through a new service instance', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-service-isolation';
    const service = serviceOn(factory, dbName);
    const first = await service.create('m7-service-isolation-a');
    const second = await service.create('m7-service-isolation-b');
    expect(first.worldId).not.toBe(second.worldId);
    const listed = await service.listStored();
    expect(listed).toHaveLength(2);
    expect(listed.map((item) => item.worldId).sort()).toEqual([first.worldId, second.worldId].sort());
    service.close();

    const reopened = serviceOn(factory, dbName);
    expect(hashCanonical(await reopened.load(first.worldId))).toBe(hashCanonical(first));
    expect(hashCanonical(await reopened.load(second.worldId))).toBe(hashCanonical(second));
    reopened.close();
  });
});

describe('M7 engine worker service: advance, cancel, save and import', () => {
  it('advances N months one revision per month with progress, duplicate/stale semantics and survives reload', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-service-advance';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m7-service-advance');
    const actorId = controlledId(created);
    const progress: M7AdvanceProgress[] = [];
    const result = await service.advance(advanceCommand(actorId, 0, 'cmd-m7-advance-2', 2), (entry) => {
      progress.push(entry);
    });
    expect(result).toMatchObject({ status: 'applied', commandId: 'cmd-m7-advance-2', revision: 2, duplicate: false });
    if (result.status !== 'applied') throw new Error('expected applied advance');
    expect(result.events.length).toBeGreaterThan(0);
    expect(progress).toEqual([
      { completedMonths: 1, totalMonths: 2, revision: 1, monthIndex: 1 },
      { completedMonths: 2, totalMonths: 2, revision: 2, monthIndex: 2 },
    ]);
    const stored = await service.load(created.worldId);
    assertValid(stored);
    expect(stored.clock.monthIndex).toBe(2);
    expect(stored.revision).toBe(2);

    const duplicate = await service.advance(advanceCommand(actorId, 0, 'cmd-m7-advance-2', 2));
    expect(duplicate).toEqual({ status: 'duplicate', commandId: 'cmd-m7-advance-2', revision: 2, duplicate: true });
    const stale = await service.advance(advanceCommand(actorId, 0, 'cmd-m7-advance-stale', 1));
    expect(stale).toMatchObject({ status: 'rejected', code: 'STALE_REVISION', revision: 2 });
    service.close();

    const reopened = serviceOn(factory, dbName);
    const reloaded = await reopened.load(created.worldId);
    expect(hashCanonical(reloaded)).toBe(hashCanonical(stored));
    expect(reloaded.clock.monthIndex).toBe(2);
    reopened.close();
  });

  it('cancels an advance at a month boundary without a partial month, persists the boundary and resumes after reload', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-service-cancel';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m7-service-cancel');
    const actorId = controlledId(created);
    const progress: M7AdvanceProgress[] = [];
    const cancelled = await service.advance(
      advanceCommand(actorId, 0, 'cmd-m7-advance-cancel', 3),
      async (entry) => {
        progress.push(entry);
        if (entry.completedMonths === 1) {
          await expect(service.handle({ type: 'cancel', commandId: 'cmd-m7-advance-cancel' })).resolves.toBe(true);
        }
      },
    );
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      commandId: 'cmd-m7-advance-cancel',
      monthsCompleted: 1,
      monthsRequested: 3,
      revision: 1,
    });
    expect(progress).toEqual([{ completedMonths: 1, totalMonths: 3, revision: 1, monthIndex: 1 }]);

    const afterCancel = await service.load(created.worldId);
    assertValid(afterCancel);
    expect(afterCancel.revision).toBe(1);
    expect(afterCancel.clock.monthIndex).toBe(1);
    const cancelledHash = hashCanonical(afterCancel);
    service.close();

    const resumed = serviceOn(factory, dbName);
    const loaded = await resumed.load(created.worldId);
    expect(hashCanonical(loaded)).toBe(cancelledHash);

    const changedFewer = await resumed.advance(advanceCommand(actorId, 1, 'cmd-m7-advance-cancel', 2));
    expect(changedFewer).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED', revision: 1 });
    const changedPolicy = await resumed.advance(advanceCommand(actorId, 1, 'cmd-m7-advance-cancel', 3, 'important-events'));
    expect(changedPolicy).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED', revision: 1 });
    expect(hashCanonical(await resumed.load(created.worldId))).toBe(cancelledHash);

    const resumeProgress: M7AdvanceProgress[] = [];
    const resumedResult = await resumed.advance(
      advanceCommand(actorId, 1, 'cmd-m7-advance-cancel', 3),
      (entry) => { resumeProgress.push(entry); },
    );
    expect(resumedResult).toMatchObject({ status: 'applied', commandId: 'cmd-m7-advance-cancel', revision: 3 });
    expect(resumeProgress.map((entry) => entry.completedMonths)).toEqual([2, 3]);
    const finalState = await resumed.load(created.worldId);
    assertValid(finalState);
    expect(finalState.clock.monthIndex).toBe(3);
    expect(finalState.revision).toBe(3);
    resumed.close();
  });

  it('round-trips save/load/export/import through m7Store, m7Archive and fake-indexeddb preserving the canonical hash and supernatural slice', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-service-roundtrip';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m7-service-roundtrip');
    const actorId = controlledId(created);
    const advanced = await service.advance(advanceCommand(actorId, 0, 'cmd-m7-roundtrip-advance', 1));
    expect(advanced.status).toBe('applied');

    const expected = await service.load(created.worldId);
    const saved = await service.save();
    expect(saved).toMatchObject({
      worldId: created.worldId,
      revision: 1,
      savedAtEpochMs: 1_000,
      checkpointCreated: false,
    });
    expect(saved.checksum).toBe(hashCanonical(expected));
    const exported = await service.exportPortable(created.worldId);
    expect(typeof exported).toBe('string');
    service.close();

    const reopened = serviceOn(factory, dbName);
    const loaded = await reopened.load(created.worldId);
    expect(hashCanonical(loaded)).toBe(hashCanonical(expected));
    expect(loaded.supernatural).toEqual(expected.supernatural);

    const target = serviceOn(new IDBFactory(), 'm7-service-roundtrip-target');
    const imported = await target.importPortable(exported);
    assertValid(imported);
    expect(hashCanonical(imported)).toBe(hashCanonical(expected));
    expect(imported.supernatural).toEqual(expected.supernatural);
    const importedAgain = await target.importPortable(exported);
    expect(hashCanonical(importedAgain)).toBe(hashCanonical(expected));
    expect((await target.listStored()).filter((item) => item.worldId === imported.worldId)).toHaveLength(1);

    const storedBeforeErrors = await target.listStored();
    await expectServiceError(target.importPortable('{not json'), 'IMPORT_INVALID_JSON');
    await expectServiceError(target.importPortable('{"format":"nope"}'), 'IMPORT_INVALID_FORMAT');
    await expectServiceError(
      target.importPortable('{"format":"shinobi-chronicles-save","formatVersion":1,"engineVersion":"9.9.9","state":{}}'),
      'IMPORT_INCOMPATIBLE',
    );
    await expectServiceError(target.importPortable('x'.repeat(MAX_ARCHIVE_BYTES + 1)), 'IMPORT_TOO_LARGE');
    expect(await target.listStored()).toEqual(storedBeforeErrors);

    await expectServiceError(target.load('world_missing'), 'NOT_FOUND');
    await expectServiceError(target.exportPortable('world_missing'), 'NOT_FOUND');
    reopened.close();
    target.close();
  });
});
