import fc from 'fast-check';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import {
  advanceM5Month,
  executeM5Command,
  type M5ArchiveBudgetContext,
} from '../../src/simulation/core/m5Engine';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import {
  M5_OFFICE_PROVINCE_BY_ID,
  createM5WorldStateSchema,
  hashM5WorldState,
} from '../../src/simulation/core/m5State';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import type { M5ArchiveEvent, M5WorldState } from '../../src/simulation/core/m5Types';
import type { M5BudgetEmission } from '../../src/simulation/core/m5Budget';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { hashCanonical } from '../../src/simulation/core/hash';
import { ContentRegistry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World } from '../../src/simulation/core/state';
import { createM4World } from '../../src/persistence/m4Migration';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { advanceM4Month, type M4ArchiveBudgetContext } from '../../src/simulation/core/m4Engine';
import { openM4SaveStore } from '../../src/persistence/m4Store';
import { openM3SaveStore } from '../../src/persistence/m3Store';
import {
  M5SaveConflictError,
  M5MigrationConflictError,
  openM5SaveStore,
} from '../../src/persistence/m5Store';
import { m5CommandResultSchema, type M5CommandResult } from '../../src/simulation/core/m5Commands';
import { validateM5ArchiveState, validateM5PortableHistoryV4 } from '../../src/persistence/m5Archive';
import { failObjectStoreWrites } from './m1TestStoreHelpers';

const REGISTRY = createM5ContentRegistry();
const SCHEMA = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const HIDDEN_LEAF = 'shinobi-m1:location-hidden-leaf';
const TRAINING_GROUND = 'shinobi-m1:location-training-ground';
const ARENA_P1 = 'shinobi-m4:arena-p1';
const BASIC_M5_TECHNIQUE = 'shinobi-m5:technique-01';

function assertValid(state: M5WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function contractFactsFor(state: M5WorldState): NonNullable<M5ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M5ArchiveBudgetContext['contractFactsById']>;
}

function eventBudgetFields(event: M5ArchiveEvent) {
  const candidate = event as {
    readonly budgetClass?: M5BudgetEmission['budgetClass'];
    readonly commandExecutionId?: string | null;
  };
  if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined) return null;
  return { budgetClass: candidate.budgetClass, commandExecutionId: candidate.commandExecutionId };
}

function currentArchive(state: M5WorldState): M5ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m5-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M5ArchiveEvent[]>();
  for (const event of current) {
    const fields = eventBudgetFields(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const list = groups.get(fields.commandExecutionId) ?? [];
    list.push(event);
    groups.set(fields.commandExecutionId, list);
  }
  const emissions: M5BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of current) {
    const fields = eventBudgetFields(event);
    if (!fields) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = fields;
    let source: M5BudgetEmission['source'];
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization' ? 'initialization' : budgetClass === 'migration' ? 'migration' : 'ordinary_command';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (groups.get(commandExecutionId)?.some((item) => item.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else {
      source = 'ordinary_command';
    }
    const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
    const contractId = budgetClass === 'contract_monthly'
      ? (typeof payload.contractId === 'string'
        ? payload.contractId
        : (event as { participants?: readonly { kind: string; id: string }[] }).participants?.find((participant) => participant.kind === 'contract')?.id ?? null)
      : null;
    const settlementId = budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
      ? String(payload.settlementId)
      : null;
    emissions.push({ budgetClass, source, commandExecutionId, contractId, settlementId });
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
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function nextArchive(state: M5WorldState): M5ArchiveBudgetContext {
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
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function send(
  state: M5WorldState,
  kind: string,
  payload: Record<string, unknown>,
  commandId: string,
): { result: M5CommandResult; state: M5WorldState } {
  const outcome = executeM5Command(state, {
    commandId,
    actorId: state.politics.controlledCharacterId!,
    expectedRevision: state.revision,
    kind,
    payload,
  }, currentArchive(state));
  m5CommandResultSchema.parse(outcome.result);
  return outcome;
}

function advance(state: M5WorldState): M5WorldState {
  const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status !== 'applied') throw new Error(`month did not apply: ${outcome.result.status}`);
  assertValid(outcome.state);
  return outcome.state;
}

function freshWorld(seed: string): M5WorldState {
  return createM5World({ seed, registry: REGISTRY });
}

function accountId(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

function stageTeaching(state: M5WorldState) {
  const next = structuredClone(state);
  const teacherId = next.politics.controlledCharacterId!;
  const teacher = next.characters.find((character) => character.characterId === teacherId)!;
  teacher.skills.taijutsu = { xp: 150 };
  const teacherGoal = next.goals.find((goal) =>
    goal.actorId === teacherId && goal.kind === 'improve_skill' && goal.targetId === 'taijutsu' && goal.status === 'open')!;
  if (teacherGoal.kind === 'improve_skill') {
    teacherGoal.progress = Math.min(teacherGoal.targetXP, 150 - teacherGoal.cycleStartXp);
  }
  const learner = next.characters.find((character) =>
    character.status === 'living'
    && character.characterId !== teacherId
    && character.locationId === teacher.locationId
    && character.skills.taijutsu !== undefined
    && character.activeActivityId === null);
  if (!learner) throw new Error('no co-located taijutsu learner');
  assertValid(next);
  return { state: next, teacherId, learnerId: learner.characterId };
}

function stageCombat(state: M5WorldState) {
  const next = structuredClone(state);
  const allyId = next.politics.controlledCharacterId!;
  const opponent = next.characters
    .filter((character) => character.status === 'living' && character.characterId !== allyId)
    .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
  for (const character of next.characters) {
    if (character.characterId === allyId || character.characterId === opponent.characterId) {
      character.locationId = HIDDEN_LEAF;
      character.activeActivityId = null;
    }
  }
  next.activities = next.activities.filter((activity) => activity.actorId !== allyId && activity.actorId !== opponent.characterId);
  for (const characterId of [allyId, opponent.characterId]) {
    const health = next.healthByCharacterId[characterId]!;
    health.vitality = 1_000;
    health.energy = 1_000;
    health.injuries = [];
    health.captivity = null;
    health.lastEscapeAttemptMonthIndex = null;
    health.lastCaptivityExitMonthIndex = null;
  }
  assertValid(next);
  return { state: next, allyId, opponentId: opponent.characterId };
}

function richWorld(seed = 'm5-store-rich'): M5WorldState {
  let state = freshWorld(seed);
  const teaching = stageTeaching(state);
  state = send(teaching.state, 'start_teaching', {
    teacherId: teaching.teacherId,
    learnerId: teaching.learnerId,
    skillId: 'taijutsu',
  }, `${seed}-teaching`).state;
  const staged = structuredClone(state);
  const activity = staged.activities.find((candidate) => candidate.kind === 'teach')!;
  (activity as { remainingMonths: number }).remainingMonths = 1;
  assertValid(staged);
  state = advance(staged);
  const actorId = state.politics.controlledCharacterId!;
  state = send(state, 'set_sandbox_settings', {
    actingCharacterId: actorId,
    lifespanScaleBp: 2_500,
  }, `${seed}-sandbox`).state;
  state = send(state, 'create_contract', {
    actingCharacterId: actorId,
    issuerAccountId: accountId('shinobi-m3:settlement-s1', 'shinobi-m3:resource-currency'),
    objective: { kind: 'reach_province', targetProvinceId: TRAINING_GROUND },
    deadlineMonthIndex: 12,
    rewardResourceId: 'shinobi-m3:resource-currency',
    rewardQuantity: 1,
  }, `${seed}-contract`).state;
  const combat = stageCombat(state);
  const fought = send(combat.state, 'start_combat', {
    arenaId: ARENA_P1,
    mode: 'hostile',
    objective: { kind: 'defeat' },
    allyIds: [combat.allyId],
    opponentIds: [combat.opponentId],
    ordersByCharacterId: {
      [combat.allyId]: [
        { condition: { kind: 'always' }, actionId: 'strike', techniqueId: BASIC_M5_TECHNIQUE },
        { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
      ],
    },
    interruptionPolicy: 'none',
  }, `${seed}-combat`);
  if (fought.result.status !== 'applied') throw new Error(`combat rejected: ${fought.result.status}`);
  state = advance(fought.state);
  assertValid(state);
  return state;
}

async function openRaw(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function readM5Raw(factory: IDBFactory, dbName: string, worldId: string) {
  const database = await openRaw(factory, dbName);
  try {
    return await new Promise<{
      head: unknown;
      checkpoints: unknown[];
      quarantined: unknown[];
    }>((resolve, reject) => {
      const transaction = database.transaction(['m5Worlds', 'm5Checkpoints', 'm5Quarantine'], 'readonly');
      const head = transaction.objectStore('m5Worlds').get(worldId);
      const checkpoints = transaction.objectStore('m5Checkpoints').index('worldId').getAll(worldId);
      const quarantined = transaction.objectStore('m5Quarantine').getAll();
      transaction.oncomplete = () => resolve({
        head: head.result,
        checkpoints: checkpoints.result,
        quarantined: quarantined.result,
      });
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function readStoresRaw(factory: IDBFactory, dbName: string, storeNames: readonly string[]): Promise<Record<string, unknown>> {
  const database = await openRaw(factory, dbName);
  try {
    return await new Promise<Record<string, unknown>>((resolve, reject) => {
      const transaction = database.transaction([...storeNames], 'readonly');
      const output: Record<string, unknown> = {};
      for (const storeName of storeNames) {
        const request = transaction.objectStore(storeName).getAll();
        request.onsuccess = () => { output[storeName] = request.result; };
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

async function putM5Head(factory: IDBFactory, dbName: string, record: unknown): Promise<void> {
  const database = await openRaw(factory, dbName);
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('m5Worlds', 'readwrite');
      transaction.objectStore('m5Worlds').put(record as never);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/**
 * Same production M4/M5 packs plus one extra test pack: the target content hash
 * changes while every frozen source pack remains available, so a migration of
 * the same source has a different migration identity.
 */
function extraPackRegistry(): ContentRegistry {
  const productionM3 = createM3MapRegistry();
  const m3Definitions = productionM3.definitions();
  const m3Packs = productionM3.manifest().packs
    .filter((pack) => pack.id !== 'shinobi-m4' && pack.id !== 'shinobi-m5')
    .map((pack) => ({
      id: pack.id,
      version: pack.version,
      definitions: m3Definitions.filter((definition) => definition.id.startsWith(`${pack.id}:`)),
    }));
  const productionM4 = createM4Registry();
  const m4Definitions = productionM4.definitions();
  const m4Pack = {
    id: 'shinobi-m4',
    version: '1.0.0',
    definitions: m4Definitions.filter((definition) => definition.id.startsWith('shinobi-m4:')),
  };
  const m5Definitions = REGISTRY.definitions();
  const m5Pack = {
    id: 'shinobi-m5',
    version: '1.0.0',
    definitions: m5Definitions.filter((definition) => definition.id.startsWith('shinobi-m5:')),
  };
  const extra = {
    id: 'm5test',
    version: '1.0.0',
    definitions: [{
      id: 'm5test:location-extra',
      kind: 'location',
      version: '1.0.0',
      data: { displayKey: 'location.extra' },
    }],
  };
  return new ContentRegistry([...m3Packs, m4Pack, m5Pack, extra]);
}

async function m4SourceInDefaultStore(factory: IDBFactory, seed: string) {
  const m4Registry = createM4Registry();
  const source = createM4World({ seed, registry: m4Registry });
  const m4Store = openM4SaveStore({ indexedDB: factory });
  await m4Store.save(source, source.events, m4Registry, { expectedPreviousRevision: null });
  m4Store.close();
  return { source, m4Registry };
}

/** Advances a frozen M4 source snapshot one month, keeping its sourceWorldId. */
function advanceM4SourceSnapshot(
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

async function m3SourceInDefaultStore(factory: IDBFactory, seed: string) {
  const m3Registry = createM3MapRegistry();
  const source = createM3World({ seed, registry: m3Registry });
  const m3Store = openM3SaveStore({ indexedDB: factory, dbName: 'shinobi-chronicles' });
  await m3Store.save(source, source.events, m3Registry, { expectedPreviousRevision: null });
  return { source, m3Registry, m3Store };
}

describe('M5 IndexedDB world store', () => {
  it('[M5-PER-01] saves and reloads every durable field of a rich schema-7 world', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-store-roundtrip';
    const state = richWorld('m5-store-roundtrip');
    const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 500 });
    const saved = await store.save(state, state.events, REGISTRY, { expectedPreviousRevision: null });
    expect(saved).toMatchObject({ worldId: state.worldId, revision: state.revision, checkpointCreated: false });
    store.close();

    const reopened = openM5SaveStore({ indexedDB: factory, dbName });
    const loaded = await reopened.loadM5(state.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;
    expect(loaded.worldId).toBe(state.worldId);
    expect(loaded.revision).toBe(state.revision);
    expect(loaded.state.clock.monthIndex).toBe(state.clock.monthIndex);
    expect(loaded.state.revision).toBe(state.revision);
    expect(loaded.state.events).toEqual(state.events);
    expect(loaded.history.events).toEqual(state.events);
    expect(hashCanonical(loaded.state)).toBe(hashCanonical(state));
    expect(hashM5WorldState(loaded.state)).toBe(hashM5WorldState(state));
    expect(loaded.state.healthByCharacterId).toEqual(state.healthByCharacterId);
    expect(loaded.state.contracts).toEqual(state.contracts);
    expect(loaded.state.relationships).toEqual(state.relationships);
    expect(loaded.state.memories).toEqual(state.memories);
    expect(loaded.state.mentorLinks).toEqual(state.mentorLinks);
    expect(loaded.state.completedTeachings).toEqual(state.completedTeachings);
    expect(loaded.state.politics.clans).toEqual(state.politics.clans);
    expect(loaded.state.politics.clanMemberships).toEqual(state.politics.clanMemberships);
    expect(loaded.state.sandbox).toEqual(state.sandbox);
    expect(loaded.header.revision).toBe(state.revision);
    expect(loaded.header.currentMonthIndex).toBe(state.clock.monthIndex);
    expect(await reopened.readArchivedEvents(state.worldId, REGISTRY)).toEqual(state.events);
    expect(validateM5PortableHistoryV4(loaded.history, { header: loaded.header }).headSequence)
      .toBe(state.eventSequence);
    expect(validateM5ArchiveState(loaded.state, loaded.history, {
      officeProvinceById: M5_OFFICE_PROVINCE_BY_ID,
    }, loaded.header).worldId).toBe(state.worldId);

    const listed = await reopened.listWorlds(REGISTRY);
    expect(listed).toEqual([{
      worldId: state.worldId,
      revision: state.revision,
      savedAtEpochMs: 500,
      compatibility: 'current',
    }]);
    reopened.close();
  });

  it('[M5-PER-06] exports and imports into fresh storage with identical canonical state and no duplicates', { timeout: 60_000 }, async () => {
    const state = richWorld('m5-store-portable');
    const source = openM5SaveStore({ indexedDB: new IDBFactory(), dbName: 'm5-store-portable-source', now: () => 501 });
    await source.save(state, state.events, REGISTRY, { expectedPreviousRevision: null });
    const text = await source.exportPortableArchive(state.worldId, REGISTRY, 123);
    source.close();

    const factory = new IDBFactory();
    const target = openM5SaveStore({ indexedDB: factory, dbName: 'm5-store-portable-target' });
    const installed = await target.installPortableArchive(text, REGISTRY);
    expect(hashCanonical(installed)).toBe(hashCanonical(state));
    const again = await target.installPortableArchive(text, REGISTRY);
    expect(hashCanonical(again)).toBe(hashCanonical(state));
    target.close();

    const reopened = openM5SaveStore({ indexedDB: factory, dbName: 'm5-store-portable-target' });
    const loaded = await reopened.loadM5(state.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;
    expect(hashCanonical(loaded.state)).toBe(hashCanonical(state));
    expect(loaded.history.events).toHaveLength(state.events.length);
    expect(loaded.history.events).toEqual(state.events);
    expect(loaded.state.contracts).toHaveLength(1);
    expect(loaded.state.contracts).toEqual(state.contracts);
    expect(loaded.state.relationships).toEqual(state.relationships);
    expect(loaded.state.healthByCharacterId).toEqual(state.healthByCharacterId);
    expect(loaded.state.politics.clans).toEqual(state.politics.clans);
    expect(loaded.state.sandbox).toEqual(state.sandbox);
    reopened.close();
  });

  it('[M5-PER-02] rejects stale expected-revision saves without replacing the head', { timeout: 60_000 }, async () => {
    const state = freshWorld('m5-store-conflict');
    const store = openM5SaveStore({ indexedDB: new IDBFactory(), dbName: 'm5-store-conflict', now: () => 10 });
    await store.save(state, state.events, REGISTRY, { expectedPreviousRevision: null });

    await expect(store.save(state, state.events, REGISTRY, { expectedPreviousRevision: null }))
      .rejects.toBeInstanceOf(M5SaveConflictError);
    const advanced = advance(state);
    await store.save(advanced, advanced.events, REGISTRY, { expectedPreviousRevision: state.revision });
    await expect(store.save(advanced, advanced.events, REGISTRY, { expectedPreviousRevision: state.revision }))
      .rejects.toBeInstanceOf(M5SaveConflictError);

    const loaded = await store.loadM5(state.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.revision).toBe(advanced.revision);
      expect(hashCanonical(loaded.state)).toBe(hashCanonical(advanced));
    }
    store.close();
  });

  it('[M5-PER-02] rolls back an interrupted write and keeps the previous checkpoint and head intact', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-store-interrupted';
    const first = freshWorld('m5-store-interrupted');
    const second = advance(first);
    const third = advance(second);
    const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 100 });
    await store.save(first, first.events, REGISTRY, { expectedPreviousRevision: null });
    const secondSave = await store.save(second, second.events, REGISTRY, { expectedPreviousRevision: first.revision });
    expect(secondSave.checkpointCreated).toBe(true);
    store.close();

    const rawBefore = await readM5Raw(factory, dbName, first.worldId);
    const failing = openM5SaveStore({
      indexedDB: failObjectStoreWrites(factory, 'm5Worlds', new Error('simulated M5 head write failure')),
      dbName,
      now: () => 200,
    });
    await expect(failing.save(third, third.events, REGISTRY, { expectedPreviousRevision: second.revision }))
      .rejects.toThrow('simulated M5 head write failure');
    failing.close();

    expect(await readM5Raw(factory, dbName, first.worldId)).toEqual(rawBefore);

    const reopened = openM5SaveStore({ indexedDB: factory, dbName });
    const loaded = await reopened.loadM5(first.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;
    expect(loaded.revision).toBe(second.revision);
    expect(hashCanonical(loaded.state)).toBe(hashCanonical(second));
    expect(loaded.history.events).toEqual(second.events);
    reopened.close();
  });

  it('[M5-PER-02] recovers a damaged head from the checkpoint, quarantines the displaced copy and leaves damaged data untouched', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-store-recovery';
    const first = freshWorld('m5-store-recovery');
    const second = advance(first);
    const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 100 });
    await store.save(first, first.events, REGISTRY, { expectedPreviousRevision: null });
    await store.save(second, second.events, REGISTRY, { expectedPreviousRevision: first.revision });
    store.close();

    const corruptedHead = {
      worldId: first.worldId,
      revision: 99,
      savedAtEpochMs: 999,
      state: { corrupted: true },
      stateChecksum: `sha256:${'0'.repeat(64)}`,
      header: { corrupted: true },
      history: { corrupted: true },
    };
    await putM5Head(factory, dbName, corruptedHead);

    const reopened = openM5SaveStore({ indexedDB: factory, dbName, now: () => 300 });
    const recovered = await reopened.loadM5(first.worldId, REGISTRY);
    expect(recovered.status).toBe('recovered');
    if (recovered.status !== 'recovered') return;
    expect(recovered.quarantined).toBe(true);
    expect(recovered.revision).toBe(first.revision);
    expect(hashCanonical(recovered.state)).toBe(hashCanonical(first));
    expect(recovered.history.events).toEqual(first.events);

    const raw = await readM5Raw(factory, dbName, first.worldId);
    expect(raw.quarantined).toHaveLength(1);
    expect((raw.quarantined[0] as { record: unknown }).record).toEqual(corruptedHead);
    expect(raw.head).toMatchObject({ worldId: first.worldId, revision: first.revision });

    const reloaded = await reopened.loadM5(first.worldId, REGISTRY);
    expect(reloaded.status).toBe('loaded');
    if (reloaded.status === 'loaded') {
      expect(hashCanonical(reloaded.state)).toBe(hashCanonical(first));
    }
    reopened.close();
  });

  it('[M5-PER-02] reports corruption without overwriting damaged data when no checkpoint can recover it', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-store-corrupt';
    const world = freshWorld('m5-store-corrupt');
    const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 100 });
    await store.save(world, world.events, REGISTRY, { expectedPreviousRevision: null });
    store.close();

    const damaged = {
      worldId: world.worldId,
      revision: 5,
      savedAtEpochMs: 1,
      state: {},
      stateChecksum: 'bad',
      header: {},
      history: {},
    };
    await putM5Head(factory, dbName, damaged);

    const reopened = openM5SaveStore({ indexedDB: factory, dbName });
    const loaded = await reopened.loadM5(world.worldId, REGISTRY);
    expect(loaded.status).toBe('corrupt');
    if (loaded.status !== 'corrupt') return;
    expect(loaded.problems.length).toBeGreaterThan(0);
    const raw = await readM5Raw(factory, dbName, world.worldId);
    expect(raw.head).toEqual(damaged);
    expect(raw.quarantined).toHaveLength(0);
    await expect(reopened.readArchivedEvents(world.worldId, REGISTRY)).rejects.toThrow();
    reopened.close();
  });

  it('[M5-PER-07] keeps two worlds isolated in one storage partition', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-store-two-worlds';
    const a = freshWorld('m5-store-world-a');
    const b = advance(freshWorld('m5-store-world-b'));
    const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 50 });
    await store.save(a, a.events, REGISTRY, { expectedPreviousRevision: null });
    await store.save(b, b.events, REGISTRY, { expectedPreviousRevision: null });
    const aLoaded = await store.loadM5(a.worldId, REGISTRY);
    const bLoaded = await store.loadM5(b.worldId, REGISTRY);
    expect(aLoaded.status).toBe('loaded');
    expect(bLoaded.status).toBe('loaded');
    if (aLoaded.status !== 'loaded' || bLoaded.status !== 'loaded') return;
    expect(hashCanonical(aLoaded.state)).toBe(hashCanonical(a));
    expect(hashCanonical(bLoaded.state)).toBe(hashCanonical(b));
    expect(aLoaded.state.worldId).not.toBe(bLoaded.state.worldId);

    const listed = await store.listWorlds(REGISTRY);
    expect(listed.map((item) => item.worldId).sort(compareStableIds))
      .toEqual([a.worldId, b.worldId].sort(compareStableIds));
    expect(listed.every((item) => item.compatibility === 'current')).toBe(true);

    const advancedA = advance(a);
    await store.save(advancedA, advancedA.events, REGISTRY, { expectedPreviousRevision: a.revision });
    const bAfter = await store.loadM5(b.worldId, REGISTRY);
    expect(bAfter.status).toBe('loaded');
    if (bAfter.status !== 'loaded') return;
    expect(hashCanonical(bAfter.state)).toBe(hashCanonical(b));
    store.close();
  });

  it('[M5-PER-03] rejects corrupt imports without touching existing saves', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-store-corrupt-import';
    const existing = freshWorld('m5-store-existing');
    const exported = richWorld('m5-store-exported');
    const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 75 });
    await store.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
    const before = await readM5Raw(factory, dbName, existing.worldId);

    const temp = openM5SaveStore({ indexedDB: new IDBFactory(), dbName: 'm5-store-export-temp' });
    await temp.save(exported, exported.events, REGISTRY, { expectedPreviousRevision: null });
    const text = await temp.exportPortableArchive(exported.worldId, REGISTRY, 1);
    temp.close();
    const parsed = JSON.parse(text) as { checksum: string };
    parsed.checksum = `sha256:${'0'.repeat(64)}`;
    await expect(store.installPortableArchive(JSON.stringify(parsed), REGISTRY)).rejects.toThrow();
    await expect(store.installPortableArchive(text.slice(0, 50), REGISTRY)).rejects.toThrow();

    const loaded = await store.loadM5(existing.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashCanonical(loaded.state)).toBe(hashCanonical(existing));
    expect(await readM5Raw(factory, dbName, existing.worldId)).toEqual(before);
    expect(await store.loadM5(exported.worldId, REGISTRY)).toEqual({ status: 'empty' });
    store.close();
  });

  it('[M5-PER-05] migrates a stored M4 world atomically, preserves the stored source and is idempotent/conflicting', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const { source } = await m4SourceInDefaultStore(factory, 'm5-store-m4-stored');
    const sourceBefore = await readStoresRaw(factory, 'shinobi-chronicles-m4', ['m4Worlds']);

    const store = openM5SaveStore({ indexedDB: factory, dbName: 'm5-store-m4-target', now: () => 1000 });
    const outcome = await store.migrateStoredM4World(source.worldId, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.sourceWorldId).toBe(source.worldId);
    expect(outcome.state.worldId).not.toBe(source.worldId);
    expect(outcome.state.politics.clans).toHaveLength(2);
    expect(outcome.state.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: 10_000 });
    const loaded = await store.loadM5(outcome.worldId, REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashCanonical(loaded.state)).toBe(hashCanonical(outcome.state));
      expect(loaded.state.origin).toBe(`migrated:${outcome.migrationId}`);
    }
    expect(await readStoresRaw(factory, 'shinobi-chronicles-m4', ['m4Worlds'])).toEqual(sourceBefore);

    const second = await store.migrateStoredM4World(source.worldId, REGISTRY);
    expect(second.alreadyMigrated).toBe(true);
    expect(second.worldId).toBe(outcome.worldId);
    expect(hashCanonical(second.state)).toBe(hashCanonical(outcome.state));

    await expect(store.migrateStoredM4World(source.worldId, extraPackRegistry()))
      .rejects.toBeInstanceOf(M5MigrationConflictError);
    expect(await readStoresRaw(factory, 'shinobi-chronicles-m4', ['m4Worlds'])).toEqual(sourceBefore);
    const listed = await store.listWorlds(REGISTRY);
    expect(listed.map((item) => item.worldId)).toEqual([outcome.worldId]);
    store.close();
  });

  it('[M5-PER-05] migrates portable M4 archives preserving identity idempotently and rejecting conflicts', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const { source } = await m4SourceInDefaultStore(factory, 'm5-store-m4-portable');
    const m4Read = openM4SaveStore({ indexedDB: factory });
    const m4Text = await m4Read.exportPortableArchive(source.worldId, createM4Registry(), 123);
    m4Read.close();
    const sourceBefore = await readStoresRaw(factory, 'shinobi-chronicles-m4', ['m4Worlds']);

    const targetFactory = new IDBFactory();
    const store = openM5SaveStore({ indexedDB: targetFactory, dbName: 'm5-store-m4-portable' });
    const outcome = await store.migratePortableM4World(m4Text, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    const again = await store.migratePortableM4World(m4Text, REGISTRY);
    expect(again.alreadyMigrated).toBe(true);
    expect(again.worldId).toBe(outcome.worldId);
    expect(hashCanonical(again.state)).toBe(hashCanonical(outcome.state));
    await expect(store.migratePortableM4World(m4Text, extraPackRegistry()))
      .rejects.toBeInstanceOf(M5MigrationConflictError);
    expect(await readStoresRaw(factory, 'shinobi-chronicles-m4', ['m4Worlds'])).toEqual(sourceBefore);
    store.close();
  });

  it('[M5-PER-05] rejects a changed stored M4 source snapshot without target or source writes', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const { source, m4Registry } = await m4SourceInDefaultStore(factory, 'm5-store-m4-changed-source');
    const store = openM5SaveStore({ indexedDB: factory, dbName: 'm5-store-m4-changed-target', now: () => 1000 });
    const outcome = await store.migrateStoredM4World(source.worldId, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    const targetBefore = await readM5Raw(factory, 'm5-store-m4-changed-target', outcome.worldId);
    const listedBefore = await store.listWorlds(REGISTRY);

    const advanced = advanceM4SourceSnapshot(source);
    expect(advanced.worldId).toBe(source.worldId);
    expect(advanced.eventSequence).toBeGreaterThan(source.eventSequence);
    const m4Write = openM4SaveStore({ indexedDB: factory });
    await m4Write.save(advanced, advanced.events, m4Registry, { expectedPreviousRevision: source.revision });
    m4Write.close();
    const sourceBeforeAttempt = await readStoresRaw(factory, 'shinobi-chronicles-m4', ['m4Worlds']);

    await expect(store.migrateStoredM4World(source.worldId, REGISTRY))
      .rejects.toBeInstanceOf(M5MigrationConflictError);
    expect(await readM5Raw(factory, 'm5-store-m4-changed-target', outcome.worldId)).toEqual(targetBefore);
    expect(await store.listWorlds(REGISTRY)).toEqual(listedBefore);
    expect(await readStoresRaw(factory, 'shinobi-chronicles-m4', ['m4Worlds'])).toEqual(sourceBeforeAttempt);
    store.close();
  });

  it('[M5-PER-05] rejects a changed portable M4 source snapshot without target or source writes', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const { source, m4Registry } = await m4SourceInDefaultStore(factory, 'm5-store-m4-portable-changed');
    const m4Store = openM4SaveStore({ indexedDB: factory });
    const firstText = await m4Store.exportPortableArchive(source.worldId, m4Registry, 123);
    const advanced = advanceM4SourceSnapshot(source);
    expect(advanced.worldId).toBe(source.worldId);
    expect(advanced.eventSequence).toBeGreaterThan(source.eventSequence);
    await m4Store.save(advanced, advanced.events, m4Registry, { expectedPreviousRevision: source.revision });
    const changedText = await m4Store.exportPortableArchive(source.worldId, m4Registry, 124);
    const sourceBeforeAttempt = await readStoresRaw(factory, 'shinobi-chronicles-m4', ['m4Worlds']);
    m4Store.close();

    const targetFactory = new IDBFactory();
    const store = openM5SaveStore({ indexedDB: targetFactory, dbName: 'm5-store-m4-portable-changed' });
    const outcome = await store.migratePortableM4World(firstText, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    const targetBefore = await readM5Raw(targetFactory, 'm5-store-m4-portable-changed', outcome.worldId);
    const listedBefore = await store.listWorlds(REGISTRY);

    await expect(store.migratePortableM4World(changedText, REGISTRY))
      .rejects.toBeInstanceOf(M5MigrationConflictError);
    expect(await readM5Raw(targetFactory, 'm5-store-m4-portable-changed', outcome.worldId)).toEqual(targetBefore);
    expect(await store.listWorlds(REGISTRY)).toEqual(listedBefore);
    expect(await readStoresRaw(factory, 'shinobi-chronicles-m4', ['m4Worlds'])).toEqual(sourceBeforeAttempt);
    store.close();
  });

  it('[M5-PER-05] property: a changed source snapshot conflicts without target or source writes', { timeout: 120_000 }, async () => {
    let run = 0;
    let storedRuns = 0;
    let portableRuns = 0;
    let oneMonthDeltas = 0;
    let twoMonthDeltas = 0;
    await fc.assert(fc.asyncProperty(
      fc.tuple(
        fc.constantFrom('stored' as const, 'portable' as const),
        fc.integer({ min: 1, max: 2 }),
      ),
      async ([path, deltaMonths]) => {
        const runId = run;
        run += 1;
        if (deltaMonths === 1) oneMonthDeltas += 1;
        else twoMonthDeltas += 1;
        const seed = `m5-store-changed-prop-${runId}`;
        const sourceFactory = new IDBFactory();
        const { source, m4Registry } = await m4SourceInDefaultStore(sourceFactory, `${seed}-source`);
        const advanceSource = (snapshot: ReturnType<typeof createM4World>): ReturnType<typeof createM4World> => {
          let advanced = snapshot;
          for (let month = 0; month < deltaMonths; month += 1) advanced = advanceM4SourceSnapshot(advanced);
          return advanced;
        };
        if (path === 'stored') {
          storedRuns += 1;
          const m5DbName = `${seed}-m5`;
          const store = openM5SaveStore({ indexedDB: sourceFactory, dbName: m5DbName, now: () => 1000 });
          try {
            const sourceBeforeFirst = await readStoresRaw(sourceFactory, 'shinobi-chronicles-m4', ['m4Worlds']);
            const outcome = await store.migrateStoredM4World(source.worldId, REGISTRY);
            expect(outcome.alreadyMigrated).toBe(false);
            expect(outcome.sourceWorldId).toBe(source.worldId);
            expect(await readStoresRaw(sourceFactory, 'shinobi-chronicles-m4', ['m4Worlds']))
              .toEqual(sourceBeforeFirst);

            const targetBefore = await readM5Raw(sourceFactory, m5DbName, outcome.worldId);
            const worldsBefore = await readStoresRaw(sourceFactory, m5DbName, ['m5Worlds']);
            const listedBefore = await store.listWorlds(REGISTRY);

            const advanced = advanceSource(source);
            expect(advanced.worldId).toBe(source.worldId);
            expect(advanced.eventSequence).toBeGreaterThan(source.eventSequence);
            const m4Write = openM4SaveStore({ indexedDB: sourceFactory });
            await m4Write.save(advanced, advanced.events, m4Registry, { expectedPreviousRevision: source.revision });
            m4Write.close();
            const sourceBeforeAttempt = await readStoresRaw(sourceFactory, 'shinobi-chronicles-m4', ['m4Worlds']);

            await expect(store.migrateStoredM4World(source.worldId, REGISTRY))
              .rejects.toBeInstanceOf(M5MigrationConflictError);
            expect(await readM5Raw(sourceFactory, m5DbName, outcome.worldId)).toEqual(targetBefore);
            expect(await readStoresRaw(sourceFactory, m5DbName, ['m5Worlds'])).toEqual(worldsBefore);
            expect(await store.listWorlds(REGISTRY)).toEqual(listedBefore);
            expect(await readStoresRaw(sourceFactory, 'shinobi-chronicles-m4', ['m4Worlds']))
              .toEqual(sourceBeforeAttempt);
          } finally {
            store.close();
          }
        } else {
          portableRuns += 1;
          const m4Store = openM4SaveStore({ indexedDB: sourceFactory });
          const firstText = await m4Store.exportPortableArchive(source.worldId, m4Registry, 123);
          const advanced = advanceSource(source);
          expect(advanced.worldId).toBe(source.worldId);
          expect(advanced.eventSequence).toBeGreaterThan(source.eventSequence);
          await m4Store.save(advanced, advanced.events, m4Registry, { expectedPreviousRevision: source.revision });
          const changedText = await m4Store.exportPortableArchive(source.worldId, m4Registry, 124);
          const sourceBeforeAttempt = await readStoresRaw(sourceFactory, 'shinobi-chronicles-m4', ['m4Worlds']);
          m4Store.close();

          const targetFactory = new IDBFactory();
          const m5DbName = `${seed}-m5`;
          const store = openM5SaveStore({ indexedDB: targetFactory, dbName: m5DbName, now: () => 1000 });
          try {
            const outcome = await store.migratePortableM4World(firstText, REGISTRY);
            expect(outcome.alreadyMigrated).toBe(false);
            expect(outcome.sourceWorldId).toBe(source.worldId);
            const targetBefore = await readM5Raw(targetFactory, m5DbName, outcome.worldId);
            const worldsBefore = await readStoresRaw(targetFactory, m5DbName, ['m5Worlds']);
            const listedBefore = await store.listWorlds(REGISTRY);

            await expect(store.migratePortableM4World(changedText, REGISTRY))
              .rejects.toBeInstanceOf(M5MigrationConflictError);
            expect(await readM5Raw(targetFactory, m5DbName, outcome.worldId)).toEqual(targetBefore);
            expect(await readStoresRaw(targetFactory, m5DbName, ['m5Worlds'])).toEqual(worldsBefore);
            expect(await store.listWorlds(REGISTRY)).toEqual(listedBefore);
            expect(await readStoresRaw(sourceFactory, 'shinobi-chronicles-m4', ['m4Worlds']))
              .toEqual(sourceBeforeAttempt);
          } finally {
            store.close();
          }
        }
      },
    ), { seed: 20261216, numRuns: 6 });
    expect(storedRuns).toBeGreaterThan(0);
    expect(portableRuns).toBeGreaterThan(0);
    expect(oneMonthDeltas).toBeGreaterThan(0);
    expect(twoMonthDeltas).toBeGreaterThan(0);
  });

  it('[M5-PER-05] migrates a stored M3 world atomically, preserves the source store and is idempotent', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const { source, m3Store } = await m3SourceInDefaultStore(factory, 'm5-store-m3-stored');
    const sourceBefore = await readStoresRaw(
      factory,
      'shinobi-chronicles',
      ['worlds', 'objectiveArchives', 'objectiveEvents'],
    );
    m3Store.close();

    const store = openM5SaveStore({ indexedDB: factory, dbName: 'm5-store-m3-target', now: () => 1000 });
    const outcome = await store.migrateStoredM3World(source.worldId, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.marker.payload.sourceEngineVersion).toBe('0.5.0');
    expect(outcome.state.politics.clans).toHaveLength(2);
    expect(outcome.state.characters.every((character) =>
      character.bloodlineId === null && character.professionId === null)).toBe(true);
    expect(hashCanonical(outcome.state)).toBe(hashCanonical((await store.loadM5(outcome.worldId, REGISTRY) as {
      state: M5WorldState;
    }).state));
    expect(await readStoresRaw(factory, 'shinobi-chronicles', ['worlds', 'objectiveArchives', 'objectiveEvents']))
      .toEqual(sourceBefore);

    const again = await store.migrateStoredM3World(source.worldId, REGISTRY);
    expect(again.alreadyMigrated).toBe(true);
    expect(hashCanonical(again.state)).toBe(hashCanonical(outcome.state));
    await expect(store.migrateStoredM3World(source.worldId, extraPackRegistry()))
      .rejects.toBeInstanceOf(M5MigrationConflictError);
    store.close();
  });

  it('[M5-PER-05] migrates a portable M3 archive idempotently and detects conflicting target identity', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const { source, m3Store } = await m3SourceInDefaultStore(factory, 'm5-store-m3-portable');
    const text = await m3Store.exportPortableArchive(source.worldId, createM3MapRegistry(), 123);
    m3Store.close();

    const targetFactory = new IDBFactory();
    const store = openM5SaveStore({ indexedDB: targetFactory, dbName: 'm5-store-m3-portable-target' });
    const outcome = await store.migratePortableM3World(text, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.marker.payload.sourceEngineVersion).toBe('0.5.0');
    const again = await store.migratePortableM3World(text, REGISTRY);
    expect(again.alreadyMigrated).toBe(true);
    expect(hashCanonical(again.state)).toBe(hashCanonical(outcome.state));
    await expect(store.migratePortableM3World(text, extraPackRegistry()))
      .rejects.toBeInstanceOf(M5MigrationConflictError);
    store.close();
  });
});
