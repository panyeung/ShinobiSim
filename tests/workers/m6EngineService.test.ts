import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import {
  createPortableArchive,
  serializePortableArchive,
} from '../../src/persistence/archive';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import {
  migrateM0ArchiveToM6,
  migrateM2SourceToM6,
  migrateM5WorldToM6,
} from '../../src/persistence/m6Migration';
import { openM5SaveStore } from '../../src/persistence/m5Store';
import { openM6SaveStore } from '../../src/persistence/m6Store';
import { parseM2PortableSource } from '../../src/persistence/m3Source';
import { createM1Registry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../../src/simulation/core/m6Queries';
import { createM6WorldStateSchema } from '../../src/simulation/core/m6State';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { hashCanonical } from '../../src/simulation/core/hash';
import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_BLUEPRINT_SLOT_IDS,
} from '../../src/simulation/civics/types';
import {
  M6EngineService,
  M6ServiceError,
} from '../../src/workers/m6EngineService';
import type {
  M6AdvanceProgress,
  M6EngineQuery,
  M6EngineQueryResult,
} from '../../src/workers/m6Protocol';
import { M5EngineService } from '../../src/workers/m5EngineService';

const REGISTRY = createM6ContentRegistry();
const M5_REGISTRY = createM5ContentRegistry();
const SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const S1 = 'shinobi-m3:settlement-s1';
const S2 = 'shinobi-m3:settlement-s2';
const S5 = 'shinobi-m3:settlement-s5';
const S6 = 'shinobi-m3:settlement-s6';
const NATION_1 = formatSequenceId('nation', 1);
const NATION_2 = formatSequenceId('nation', 2);
const NATION_3 = formatSequenceId('nation', 3);
const RIVER_CROSSING = 'shinobi-m1:location-river-crossing';
const HIDDEN_LEAF = 'shinobi-m1:location-hidden-leaf';
const CURRENCY = 'shinobi-m3:resource-currency';
const FOOD = 'shinobi-m3:resource-food';
const MATERIALS = 'shinobi-m3:resource-materials';
const BLUEPRINT_GRANARY = 'shinobi-m6:blueprint-granary';
const BLUEPRINT_WORKSHOP = 'shinobi-m6:blueprint-workshop';
const BLUEPRINT_ACADEMY = 'shinobi-m6:blueprint-academy';
const BLUEPRINT_ARCHIVE = 'shinobi-m6:blueprint-archive';

function serviceOn(factory: IDBFactory, dbName = 'm6-service-test'): M6EngineService {
  return new M6EngineService({
    store: openM6SaveStore({ indexedDB: factory, dbName, now: () => 1_000 }),
    registry: REGISTRY,
  });
}

function assertValid(state: M6WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function fresh(seed: string): M6WorldState {
  return createM6World({ seed, registry: REGISTRY });
}

function stage(base: M6WorldState, mutate: (draft: M6WorldState) => void): M6WorldState {
  const draft = structuredClone(base) as M6WorldState;
  mutate(draft);
  assertValid(draft);
  return draft;
}

async function saveStaged(factory: IDBFactory, dbName: string, state: M6WorldState): Promise<M6WorldState> {
  const store = openM6SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
  const existing = await store.loadM6(state.worldId, REGISTRY);
  const expectedPreviousRevision = existing.status === 'loaded' || existing.status === 'recovered'
    ? existing.state.revision
    : existing.status === 'empty'
      ? null
      : 0;
  await store.save(state, state.events, REGISTRY, { expectedPreviousRevision });
  store.close();
  return state;
}

async function expectServiceError(promise: Promise<unknown>, code: string): Promise<M6ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(M6ServiceError);
    expect((error as M6ServiceError).code).toBe(code);
    return error as M6ServiceError;
  }
  throw new Error(`expected M6ServiceError(${code}) but the promise resolved`);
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

function accountIdOf(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

function controlledId(state: M6WorldState): string {
  if (state.politics.controlledCharacterId === null) throw new Error('missing controlled character');
  return String(state.politics.controlledCharacterId);
}

function character(state: M6WorldState, characterId: string): M6WorldState['characters'][number] {
  const found = state.characters.find((candidate) => String(candidate.characterId) === characterId);
  if (!found) throw new Error(`missing character ${characterId}`);
  return found;
}

function settlement(state: M6WorldState, settlementId: string): M6WorldState['economy']['settlements'][number] {
  const found = state.economy.settlements.find((candidate) => candidate.settlementId === settlementId);
  if (!found) throw new Error(`missing settlement ${settlementId}`);
  return found;
}

function currencyTotal(state: M6WorldState): number {
  return state.economy.accounts.reduce((sum, account) => sum + (account.resourceId === CURRENCY ? account.balance : 0), 0);
}

function populationTotal(state: M6WorldState): number {
  return state.economy.settlements.reduce((sum, entry) => sum + entry.population, 0);
}

function moveControlled(state: M6WorldState, locationId: string): M6WorldState {
  return stage(state, (draft) => {
    character(draft, controlledId(draft)).locationId = locationId;
  });
}

function eligibleGovernor(state: M6WorldState, parentSettlementId: string, targetProvinceId: string): string {
  const parent = settlement(state, parentSettlementId);
  const officeHolders = new Set(state.politics.offices.map((office) => office.holderId).filter((id) => id !== null).map(String));
  const actorId = controlledId(state);
  const candidates = state.characters
    .filter((candidate) => candidate.status === 'living'
      && candidate.ageMonths >= 192
      && String(candidate.characterId) !== actorId
      && !officeHolders.has(String(candidate.characterId))
      && state.politics.clanMemberships.some((membership) =>
        String(membership.characterId) === String(candidate.characterId) && membership.status === 'active'))
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
  const located = candidates.find((candidate) =>
    candidate.locationId === parent.provinceId || candidate.locationId === targetProvinceId);
  if (located) return String(located.characterId);
  const fallback = candidates[0];
  if (!fallback) throw new Error('no eligible governor candidate');
  fallback.locationId = targetProvinceId;
  return String(fallback.characterId);
}

function stagePlayerAndGovernor(
  state: M6WorldState,
  targetProvinceId: string,
  parentSettlementId = S1,
): { readonly state: M6WorldState; readonly governorId: string } {
  const moved = moveControlled(state, targetProvinceId);
  const governorId = eligibleGovernor(moved, parentSettlementId, targetProvinceId);
  return { state: moved, governorId };
}

interface VillageStageSpec {
  readonly serial: number;
  readonly parentSettlementId: string;
  readonly provinceId: string;
}

function withVillages(base: M6WorldState, specs: readonly VillageStageSpec[]): M6WorldState {
  const officeHolders = new Set(base.politics.offices.map((office) => office.holderId).filter((id) => id !== null).map(String));
  const actorId = controlledId(base);
  const governors = base.characters
    .filter((candidate) => candidate.status === 'living'
      && candidate.ageMonths >= 192
      && String(candidate.characterId) !== actorId
      && !officeHolders.has(String(candidate.characterId))
      && base.politics.clanMemberships.some((membership) =>
        String(membership.characterId) === String(candidate.characterId) && membership.status === 'active'))
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))
    .slice(0, specs.length);
  return stage(base, (draft) => {
    specs.forEach((spec, index) => {
      const governor = governors[index];
      if (!governor) throw new Error('insufficient staged governors');
      const settlementId = `shinobi-m6:settlement-v${spec.serial}`;
      const officeId = `shinobi-m6:office-authority-v${spec.serial}`;
      const parent = settlement(draft, spec.parentSettlementId);
      parent.population -= 200;
      draft.economy.settlements.push({ settlementId, provinceId: spec.provinceId, population: 200 });
      for (const resourceId of [CURRENCY, FOOD, MATERIALS] as const) {
        draft.economy.accounts.push({
          kind: 'settlement',
          accountId: accountIdOf(settlementId, resourceId),
          settlementId,
          resourceId,
          balance: 0,
        });
      }
      draft.politics.offices.push({
        officeId,
        settlementId,
        holderId: governor.characterId,
        mutuallyExclusiveGroupId: 'shinobi-m3:authority-office',
      });
      draft.politics.memberships.push({ officeId, characterId: governor.characterId, status: 'active' });
      draft.politics.settlementAuthorityById[settlementId] = officeId;
      draft.civics.villages.push({
        settlementId,
        serial: spec.serial,
        parentSettlementId: spec.parentSettlementId,
        provinceId: spec.provinceId,
        officeId,
        governorCharacterId: String(governor.characterId),
        foundedMonthIndex: 0,
      });
      const nation = draft.civics.nations.find((entry) => entry.memberSettlementIds.includes(spec.parentSettlementId));
      if (!nation) throw new Error('staged village parent has no nation');
      nation.memberSettlementIds = [...nation.memberSettlementIds, settlementId].sort(compareStableIds);
      const stagedGovernor = character(draft, String(governor.characterId));
      stagedGovernor.locationId = spec.provinceId;
    });
  });
}

function stageAcademy(base: M6WorldState, skillXP = 60): M6WorldState {
  const actorId = controlledId(base);
  return stage(base, (draft) => {
    const other = draft.characters
      .filter((candidate) => candidate.status === 'living' && String(candidate.characterId) !== actorId)
      .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))[0]!;
    const actor = character(draft, actorId);
    actor.skills.taijutsu = { xp: skillXP };
    actor.skills.ninjutsu = { xp: 0 };
    actor.skills.genjutsu = { xp: 0 };
    draft.civics.institutions.push({
      institutionId: formatSequenceId('institution', 1),
      blueprintId: BLUEPRINT_ACADEMY,
      settlementId: S1,
      status: 'active',
      foundedMonthIndex: 0,
      roles: { 'scholar-1': actorId, 'scholar-2': String(other.characterId) },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    });
    draft.civics.nextInstitutionSerial = 2;
  });
}

function withWar(base: M6WorldState, score: number, declaredMonthIndex: number): M6WorldState {
  return stage(base, (draft) => {
    draft.civics.wars.push({
      warId: formatSequenceId('war', 1),
      aggressorNationId: NATION_1,
      defenderNationId: NATION_2,
      declaredMonthIndex,
      score,
      cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
      vacantMonthsA: 0,
      vacantMonthsD: 0,
    });
    draft.civics.nextWarSerial = 2;
  });
}

function replacementNonRuler(state: M6WorldState, actorId: string): M6WorldState {
  return stage(state, (draft) => {
    const officeHolders = new Set(draft.politics.offices.map((office) => office.holderId).filter((id) => id !== null).map(String));
    const replacement = draft.characters
      .filter((candidate) => candidate.status === 'living'
        && String(candidate.characterId) !== actorId
        && !officeHolders.has(String(candidate.characterId)))
      .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))[0]!;
    draft.politics.controlledCharacterId = replacement.characterId;
  });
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

function queryValue(result: M6EngineQueryResult, kind: 'list_nations'): Extract<M6EngineQueryResult, { kind: 'list_nations' }>['value'];
function queryValue(result: M6EngineQueryResult, kind: 'list_settlements_civics'): Extract<M6EngineQueryResult, { kind: 'list_settlements_civics' }>['value'];
function queryValue(result: M6EngineQueryResult, kind: 'list_institutions'): Extract<M6EngineQueryResult, { kind: 'list_institutions' }>['value'];
function queryValue(result: M6EngineQueryResult, kind: 'list_knowledge'): Extract<M6EngineQueryResult, { kind: 'list_knowledge' }>['value'];
function queryValue(result: M6EngineQueryResult, kind: 'list_research'): Extract<M6EngineQueryResult, { kind: 'list_research' }>['value'];
function queryValue(result: M6EngineQueryResult, kind: 'list_wars'): Extract<M6EngineQueryResult, { kind: 'list_wars' }>['value'];
function queryValue(result: M6EngineQueryResult, kind: M6EngineQueryResult['kind']): unknown {
  if (result.kind !== kind) throw new Error(`expected ${kind}, got ${result.kind}`);
  return result.value;
}

async function expectRejectedCommand(
  service: M6EngineService,
  worldId: string,
  command: Record<string, unknown>,
  code: string,
): Promise<void> {
  const before = await service.load(worldId);
  const result = await service.execute(command);
  expect(result).toMatchObject({
    status: 'rejected',
    commandId: command.commandId,
    revision: before.revision,
    code,
  });
  const after = await service.load(worldId);
  expect(after.revision).toBe(before.revision);
  expect(hashCanonical(after)).toBe(hashCanonical(before));
}

describe('M6 engine worker service: commands and queries', () => {
  it('creates a fresh M6 world, lists it and serves the six read-only query shapes from the engine', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-service-queries';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m6-service-queries');
    assertValid(created);
    expect(created.engineVersion).toBe('0.8.0');
    expect(created.schemaVersion).toBe(8);
    expect(created.revision).toBe(0);
    expect(created.civics.nations).toHaveLength(2);
    expect(created.civics.knowledge).toHaveLength(12);
    expect(created.civics.institutions).toEqual([]);
    expect(created.civics.research).toEqual([]);
    expect(created.civics.wars).toEqual([]);

    const listed = await service.listStored();
    expect(listed).toEqual([{ worldId: created.worldId, revision: 0, savedAtEpochMs: 1_000, compatibility: 'current' }]);

    const queryCases: M6EngineQuery[] = [
      { kind: 'list_nations' },
      { kind: 'list_settlements_civics' },
      { kind: 'list_institutions' },
      { kind: 'list_knowledge' },
      { kind: 'list_research' },
      { kind: 'list_wars' },
    ];
    for (const query of queryCases) {
      const result = await service.query(query);
      expect(result).toEqual(await service.query(query));
    }

    const nations = queryValue(await service.query({ kind: 'list_nations' }), 'list_nations');
    expect(nations).toEqual(listNations(created));
    expect(nations).toHaveLength(2);
    expect(nations[0]).toMatchObject({
      nationId: NATION_1,
      capitalSettlementId: S1,
      rulingClanId: expect.any(String),
      rulerCharacterId: controlledId(created),
      legitimacyBP: 6_000,
      vacantMonths: 0,
      foundedMonthIndex: 0,
      atWar: false,
      warId: null,
      warRole: null,
      truceUntilMonthIndex: null,
    });
    expect([...nations[0]!.memberSettlementIds].sort(compareStableIds)).toEqual(
      [...created.civics.nations[0]!.memberSettlementIds].sort(compareStableIds),
    );

    const settlements = queryValue(await service.query({ kind: 'list_settlements_civics' }), 'list_settlements_civics');
    expect(settlements).toEqual(listSettlementsCivics(created));
    expect(settlements).toHaveLength(6);
    expect(settlements[0]).toEqual({
      settlementId: S1,
      provinceId: expect.any(String),
      population: 1_000,
      nationId: NATION_1,
      isVillage: false,
      villageSerial: null,
      authorityOfficeId: expect.any(String),
      authorityHolderId: controlledId(created),
      institutionIds: [],
    });

    const institutions = queryValue(await service.query({ kind: 'list_institutions' }), 'list_institutions');
    expect(institutions).toEqual(listInstitutions(created));
    expect(institutions).toEqual([]);

    const knowledge = queryValue(await service.query({ kind: 'list_knowledge' }), 'list_knowledge');
    expect(knowledge).toEqual(listKnowledge(created));
    expect(knowledge).toHaveLength(12);
    expect(knowledge.filter((row) => row.status === 'known')).toHaveLength(4);
    for (const row of knowledge) {
      expect(typeof row.knowledgeId).toBe('string');
      expect(row.name === null || typeof row.name === 'string').toBe(true);
      expect(row.effect === null || typeof row.effect === 'object').toBe(true);
      expect(row.carrierCount).toBe(row.carrierIds.length);
      expect(row.isArchived).toBe(row.archivedInInstitutionId !== null);
    }

    const research = queryValue(await service.query({ kind: 'list_research' }), 'list_research');
    expect(research).toEqual(listResearch(created));
    expect(research).toEqual([]);

    const wars = queryValue(await service.query({ kind: 'list_wars' }), 'list_wars');
    expect(wars).toEqual(listWars(created));
    expect(wars).toEqual([]);

    await expectServiceError(service.query({ kind: 'list_nations', payload: {} }), 'INVALID_QUERY');
    await expectServiceError(service.handle({ type: 'query', query: { kind: 'nope' } } as never), 'INVALID_REQUEST');
    await expect(service.handle({ type: 'query', query: { kind: 'list_wars' } })).resolves.toEqual({
      kind: 'list_wars',
      value: [],
    });
    service.close();
  });

  it('round-trips the found_institution command with idempotent replay, id reuse, stale revision and atomic rejection', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-service-found-institution';
    const service = serviceOn(factory, dbName);
    const world = await saveStaged(factory, dbName, fresh('m6-service-found-institution'));
    await service.load(world.worldId);
    const actorId = controlledId(world);
    const command = {
      commandId: 'cmd-m6-fi-1',
      actorId,
      expectedRevision: 0,
      kind: 'found_institution',
      payload: { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY },
    };
    const applied = await service.execute(command);
    expect(applied).toMatchObject({ status: 'applied', commandId: 'cmd-m6-fi-1', revision: 1, duplicate: false });
    if (applied.status !== 'applied') throw new Error('expected applied');
    expect(applied.events[0]).toMatchObject({ type: 'institution_founded', eventFormatVersion: 6, budgetClass: 'public_command' });

    const after = await service.load(world.worldId);
    assertValid(after);
    expect(after.revision).toBe(1);
    expect(after.commandLog.some((entry) => String(entry.commandId) === 'cmd-m6-fi-1')).toBe(true);
    const institutions = queryValue(await service.query({ kind: 'list_institutions' }), 'list_institutions');
    expect(institutions).toHaveLength(1);
    expect(institutions[0]).toMatchObject({
      institutionId: formatSequenceId('institution', 1),
      blueprintId: BLUEPRINT_GRANARY,
      settlementId: S1,
      status: 'active',
      foundedMonthIndex: 0,
    });
    expect(institutions[0]!.roles.length).toBeGreaterThanOrEqual(1);

    const saved = await service.save();
    expect(saved).toMatchObject({ worldId: world.worldId, revision: 1, checkpointCreated: false });

    const duplicate = await service.execute(command);
    expect(duplicate).toEqual({ status: 'duplicate', commandId: 'cmd-m6-fi-1', revision: 1, duplicate: true });
    expect(hashCanonical(await service.load(world.worldId))).toBe(hashCanonical(after));

    const reused = await service.execute({
      ...command,
      commandId: 'cmd-m6-fi-1',
      expectedRevision: 1,
      payload: { ...command.payload, blueprintId: BLUEPRINT_WORKSHOP },
    });
    expect(reused).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED', revision: 1 });

    const stale = await service.execute({
      ...command,
      commandId: 'cmd-m6-fi-stale',
      expectedRevision: 0,
      payload: { ...command.payload, blueprintId: BLUEPRINT_WORKSHOP },
    });
    expect(stale).toMatchObject({ status: 'rejected', code: 'STALE_REVISION', revision: 1 });

    const malformed = await service.execute({ commandId: 'cmd-m6-fi-bad', kind: 'found_institution' });
    expect(malformed).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });

    const wrongActor = await service.execute({
      ...command,
      commandId: 'cmd-m6-fi-wrong-actor',
      expectedRevision: 1,
      actorId: 'character_999999',
      payload: { ...command.payload, actingCharacterId: 'character_999999' },
    });
    expect(wrongActor).toMatchObject({ status: 'rejected', code: 'UNAUTHORIZED_ACTOR', revision: 1 });
    expect(hashCanonical(await service.load(world.worldId))).toBe(hashCanonical(after));
    service.close();
  });

  it('round-trips found_village, start_research, declare_war and propose_peace success paths through the worker', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-service-five-commands';
    const service = serviceOn(factory, dbName);

    const villageBase = fresh('m6-service-found-village');
    const preparedVillage = stagePlayerAndGovernor(villageBase, RIVER_CROSSING);
    const villageWorld = await saveStaged(factory, dbName, preparedVillage.state);
    const villageActor = controlledId(villageWorld);
    await service.load(villageWorld.worldId);
    const village = await service.execute({
      commandId: 'cmd-m6-village-ok',
      actorId: villageActor,
      expectedRevision: 0,
      kind: 'found_village',
      payload: {
        actingCharacterId: villageActor,
        parentSettlementId: S1,
        provinceId: RIVER_CROSSING,
        governorCharacterId: preparedVillage.governorId,
      },
    });
    expect(village).toMatchObject({ status: 'applied', commandId: 'cmd-m6-village-ok', revision: 1, duplicate: false });
    if (village.status !== 'applied') throw new Error('expected applied found_village');
    expect(village.events).toHaveLength(1);
    expect(village.events[0]).toMatchObject({ type: 'village_founded', eventFormatVersion: 6 });
    const villageAfter = await service.load(villageWorld.worldId);
    assertValid(villageAfter);
    expect(villageAfter.economy.settlements).toHaveLength(7);
    expect(populationTotal(villageAfter)).toBe(6_000);
    expect(currencyTotal(villageAfter)).toBe(144);
    const villageSettlements = queryValue(await service.query({ kind: 'list_settlements_civics' }), 'list_settlements_civics');
    expect(villageSettlements).toHaveLength(7);
    expect(villageSettlements.find((row) => row.settlementId === 'shinobi-m6:settlement-v1')).toEqual({
      settlementId: 'shinobi-m6:settlement-v1',
      provinceId: RIVER_CROSSING,
      population: 200,
      nationId: NATION_1,
      isVillage: true,
      villageSerial: 1,
      authorityOfficeId: 'shinobi-m6:office-authority-v1',
      authorityHolderId: preparedVillage.governorId,
      institutionIds: [],
    });

    const academyWorld = await saveStaged(factory, dbName, stageAcademy(fresh('m6-service-research')));
    const academyActor = controlledId(academyWorld);
    await service.load(academyWorld.worldId);
    const research = await service.execute({
      commandId: 'cmd-m6-research-ok',
      actorId: academyActor,
      expectedRevision: 0,
      kind: 'start_research',
      payload: {
        actingCharacterId: academyActor,
        institutionId: formatSequenceId('institution', 1),
        knowledgeId: 'shinobi-m6:knowledge-05',
      },
    });
    expect(research).toMatchObject({ status: 'applied', commandId: 'cmd-m6-research-ok', revision: 1, duplicate: false });
    if (research.status !== 'applied') throw new Error('expected applied start_research');
    expect(research.events).toHaveLength(1);
    expect(research.events[0]).toMatchObject({ type: 'research_started', eventFormatVersion: 6 });
    const researchAfter = await service.load(academyWorld.worldId);
    assertValid(researchAfter);
    const researchRows = queryValue(await service.query({ kind: 'list_research' }), 'list_research');
    expect(researchRows).toHaveLength(1);
    expect(researchRows[0]).toMatchObject({
      projectId: formatSequenceId('project', 1),
      institutionId: formatSequenceId('institution', 1),
      knowledgeId: 'shinobi-m6:knowledge-05',
      startedMonthIndex: 0,
      points: 0,
      stalledMonths: 0,
      overshootMonths: 0,
      requiredPoints: expect.any(Number),
      materialsPerMonth: expect.any(Number),
    });
    expect(researchRows[0]!.scholarIds).toContain(academyActor);

    const warWorld = await saveStaged(factory, dbName, fresh('m6-service-war'));
    const warActor = controlledId(warWorld);
    await service.load(warWorld.worldId);
    const declared = await service.execute({
      commandId: 'cmd-m6-war-ok',
      actorId: warActor,
      expectedRevision: 0,
      kind: 'declare_war',
      payload: { actingCharacterId: warActor, targetNationId: NATION_2 },
    });
    expect(declared).toMatchObject({ status: 'applied', commandId: 'cmd-m6-war-ok', revision: 1, duplicate: false });
    if (declared.status !== 'applied') throw new Error('expected applied declare_war');
    expect(declared.events).toHaveLength(1);
    expect(declared.events[0]).toMatchObject({ type: 'war_declared', eventFormatVersion: 6 });
    const warRows = queryValue(await service.query({ kind: 'list_wars' }), 'list_wars');
    expect(warRows).toHaveLength(1);
    expect(warRows[0]).toMatchObject({
      warId: formatSequenceId('war', 1),
      aggressorNationId: NATION_1,
      defenderNationId: NATION_2,
      declaredMonthIndex: 0,
      durationMonths: 1,
      score: 0,
      totalFood: 0,
      totalMaterials: 0,
      totalCasualties: 0,
    });
    expect(warRows[0]!.cost).toEqual({ foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 });
    const warNations = queryValue(await service.query({ kind: 'list_nations' }), 'list_nations');
    expect(warNations[0]).toMatchObject({ atWar: true, warId: formatSequenceId('war', 1), warRole: 'aggressor' });

    const peace = await service.execute({
      commandId: 'cmd-m6-peace-ok',
      actorId: warActor,
      expectedRevision: 1,
      kind: 'propose_peace',
      payload: { actingCharacterId: warActor, warId: formatSequenceId('war', 1) },
    });
    expect(peace).toMatchObject({ status: 'applied', commandId: 'cmd-m6-peace-ok', revision: 2, duplicate: false });
    if (peace.status !== 'applied') throw new Error('expected applied propose_peace');
    expect(peace.events[0]).toMatchObject({ type: 'war_ended', eventFormatVersion: 6 });
    expect(queryValue(await service.query({ kind: 'list_wars' }), 'list_wars')).toEqual([]);
    const peaceNations = queryValue(await service.query({ kind: 'list_nations' }), 'list_nations');
    expect(peaceNations[0]).toMatchObject({ atWar: false, warId: null, truceUntilMonthIndex: 12 });
    const peaceAfter = await service.load(warWorld.worldId);
    assertValid(peaceAfter);
    expect(peaceAfter.revision).toBe(2);
    service.close();
  });

  it('surfaces every M6 rejection code atomically through the worker', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-service-rejections';
    const service = serviceOn(factory, dbName);
    const base = fresh('m6-service-rejections');
    const actorId = controlledId(base);

    // found_institution: INSTITUTION_EXISTS, BLUEPRINT_LOCKED, INSTITUTION_CAP, INSUFFICIENT_STOCK
    const institutionWorld = await saveStaged(factory, dbName, base);
    await service.load(institutionWorld.worldId);
    const founded = await service.execute({
      commandId: 'cmd-rej-fi-setup',
      actorId,
      expectedRevision: 0,
      kind: 'found_institution',
      payload: { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY },
    });
    expect(founded.status).toBe('applied');
    await expectRejectedCommand(service, institutionWorld.worldId, {
      commandId: 'cmd-rej-fi-exists',
      actorId,
      expectedRevision: 1,
      kind: 'found_institution',
      payload: { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY },
    }, 'INSTITUTION_EXISTS');

    const lockedWorld = await saveStaged(factory, dbName, stage(base, (draft) => {
      const entry = draft.civics.knowledge.find((item) => item.knowledgeId === 'shinobi-m6:knowledge-03')!;
      Object.assign(entry, { status: 'unknown', inventedMonthIndex: null, inventorId: null, carrierIds: [] });
    }));
    await expectRejectedCommand(service, lockedWorld.worldId, {
      commandId: 'cmd-rej-fi-locked',
      actorId,
      expectedRevision: 0,
      kind: 'found_institution',
      payload: { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_ARCHIVE },
    }, 'BLUEPRINT_LOCKED');

    const fullWorld = await saveStaged(factory, dbName, stage(base, (draft) => {
      const settlements = [...draft.economy.settlements].sort((left, right) => compareStableIds(left.settlementId, right.settlementId));
      const blueprints = [...CIVICS_BLUEPRINT_IDS].sort(compareStableIds);
      let serial = 1;
      outer: for (const host of settlements) {
        for (const blueprintId of blueprints) {
          if (serial > 30) break outer;
          if (host.settlementId === S1 && blueprintId === BLUEPRINT_GRANARY) continue;
          draft.civics.institutions.push({
            institutionId: formatSequenceId('institution', serial),
            blueprintId,
            settlementId: host.settlementId,
            status: 'declining',
            foundedMonthIndex: 0,
            roles: Object.fromEntries(CIVICS_BLUEPRINT_SLOT_IDS[blueprintId].map((slot) => [slot, null])),
            unpaidMonths: 0,
            vacantMonths: 0,
            decliningMonths: 0,
          });
          serial += 1;
        }
      }
      draft.civics.nextInstitutionSerial = 31;
    }));
    await expectRejectedCommand(service, fullWorld.worldId, {
      commandId: 'cmd-rej-fi-cap',
      actorId,
      expectedRevision: 0,
      kind: 'found_institution',
      payload: { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY },
    }, 'INSTITUTION_CAP');

    const brokeWorld = await saveStaged(factory, dbName, base);
    await service.load(brokeWorld.worldId);
    const drainedFood = await service.execute({
      commandId: 'cmd-rej-drain-food',
      actorId,
      expectedRevision: 0,
      kind: 'transfer_resources',
      payload: {
        actingCharacterId: actorId,
        sourceAccountId: accountIdOf(S1, FOOD),
        destinationAccountId: accountIdOf(S2, FOOD),
        resourceId: FOOD,
        quantity: 40,
      },
    });
    expect(drainedFood.status).toBe('applied');
    await expectRejectedCommand(service, brokeWorld.worldId, {
      commandId: 'cmd-rej-fi-broke',
      actorId,
      expectedRevision: 1,
      kind: 'found_institution',
      payload: { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_WORKSHOP },
    }, 'INSUFFICIENT_STOCK');
    await expectRejectedCommand(service, brokeWorld.worldId, {
      commandId: 'cmd-rej-fi-permission',
      actorId,
      expectedRevision: 1,
      kind: 'found_institution',
      payload: { actingCharacterId: actorId, settlementId: S2, blueprintId: BLUEPRINT_GRANARY },
    }, 'OFFICE_PERMISSION_DENIED');

    // start_research: KNOWLEDGE_NOT_RESEARCHABLE, RESEARCH_SLOT_BUSY, INSUFFICIENT_STOCK, UNAUTHORIZED_ACTOR
    const academyWorld = await saveStaged(factory, dbName, stageAcademy(base));
    const academyId = formatSequenceId('institution', 1);
    await expectRejectedCommand(service, academyWorld.worldId, {
      commandId: 'cmd-rej-research-known',
      actorId,
      expectedRevision: 0,
      kind: 'start_research',
      payload: { actingCharacterId: actorId, institutionId: academyId, knowledgeId: 'shinobi-m6:knowledge-01' },
    }, 'KNOWLEDGE_NOT_RESEARCHABLE');
    await expectRejectedCommand(service, academyWorld.worldId, {
      commandId: 'cmd-rej-research-prereq',
      actorId,
      expectedRevision: 0,
      kind: 'start_research',
      payload: { actingCharacterId: actorId, institutionId: academyId, knowledgeId: 'shinobi-m6:knowledge-10' },
    }, 'KNOWLEDGE_NOT_RESEARCHABLE');
    await service.load(academyWorld.worldId);
    const started = await service.execute({
      commandId: 'cmd-rej-research-setup',
      actorId,
      expectedRevision: 0,
      kind: 'start_research',
      payload: { actingCharacterId: actorId, institutionId: academyId, knowledgeId: 'shinobi-m6:knowledge-05' },
    });
    expect(started.status).toBe('applied');
    await expectRejectedCommand(service, academyWorld.worldId, {
      commandId: 'cmd-rej-research-busy',
      actorId,
      expectedRevision: 1,
      kind: 'start_research',
      payload: { actingCharacterId: actorId, institutionId: academyId, knowledgeId: 'shinobi-m6:knowledge-06' },
    }, 'RESEARCH_SLOT_BUSY');

    const lowSkillWorld = await saveStaged(factory, dbName, stageAcademy(base, 59));
    await expectRejectedCommand(service, lowSkillWorld.worldId, {
      commandId: 'cmd-rej-research-low-skill',
      actorId,
      expectedRevision: 0,
      kind: 'start_research',
      payload: { actingCharacterId: actorId, institutionId: academyId, knowledgeId: 'shinobi-m6:knowledge-05' },
    }, 'UNAUTHORIZED_ACTOR');

    const researchBrokeWorld = await saveStaged(factory, dbName, stageAcademy(base));
    await service.load(researchBrokeWorld.worldId);
    const drainedMats = await service.execute({
      commandId: 'cmd-rej-research-drain',
      actorId,
      expectedRevision: 0,
      kind: 'transfer_resources',
      payload: {
        actingCharacterId: actorId,
        sourceAccountId: accountIdOf(S1, MATERIALS),
        destinationAccountId: accountIdOf(S2, MATERIALS),
        resourceId: MATERIALS,
        quantity: 5,
      },
    });
    expect(drainedMats.status).toBe('applied');
    await expectRejectedCommand(service, researchBrokeWorld.worldId, {
      commandId: 'cmd-rej-research-broke',
      actorId,
      expectedRevision: 1,
      kind: 'start_research',
      payload: { actingCharacterId: actorId, institutionId: academyId, knowledgeId: 'shinobi-m6:knowledge-05' },
    }, 'INSUFFICIENT_STOCK');

    // found_village: OFFICE_PERMISSION_DENIED, LOCATION_NOT_ALLOWED, FOUNDING_SITE_INVALID,
    // FOUNDING_COOLDOWN, PROVINCE_SETTLEMENT_CAP, SETTLEMENT_CAP, FOUNDING_POPULATION_TOO_LOW,
    // NO_ELIGIBLE_GOVERNOR, INSUFFICIENT_STOCK
    const atTarget = moveControlled(base, RIVER_CROSSING);
    const validGovernor = eligibleGovernor(atTarget, S1, RIVER_CROSSING);
    const villageBaseWorld = await saveStaged(factory, dbName, base);
    await expectRejectedCommand(service, villageBaseWorld.worldId, {
      commandId: 'cmd-rej-village-permission',
      actorId,
      expectedRevision: 0,
      kind: 'found_village',
      payload: { actingCharacterId: actorId, parentSettlementId: S2, provinceId: HIDDEN_LEAF, governorCharacterId: validGovernor },
    }, 'OFFICE_PERMISSION_DENIED');
    await expectRejectedCommand(service, villageBaseWorld.worldId, {
      commandId: 'cmd-rej-village-location',
      actorId,
      expectedRevision: 0,
      kind: 'found_village',
      payload: { actingCharacterId: actorId, parentSettlementId: S1, provinceId: RIVER_CROSSING, governorCharacterId: validGovernor },
    }, 'LOCATION_NOT_ALLOWED');
    await expectRejectedCommand(service, villageBaseWorld.worldId, {
      commandId: 'cmd-rej-village-site',
      actorId,
      expectedRevision: 0,
      kind: 'found_village',
      payload: { actingCharacterId: actorId, parentSettlementId: S1, provinceId: HIDDEN_LEAF, governorCharacterId: validGovernor },
    }, 'FOUNDING_SITE_INVALID');

    const noGovernorWorld = await saveStaged(factory, dbName, atTarget);
    const ineligibleGovernorId = String(atTarget.politics.offices.find((office) => String(office.holderId) !== actorId)!.holderId);
    await expectRejectedCommand(service, noGovernorWorld.worldId, {
      commandId: 'cmd-rej-village-governor',
      actorId,
      expectedRevision: 0,
      kind: 'found_village',
      payload: { actingCharacterId: actorId, parentSettlementId: S1, provinceId: RIVER_CROSSING, governorCharacterId: ineligibleGovernorId },
    }, 'NO_ELIGIBLE_GOVERNOR');

    const villageBrokeWorld = await saveStaged(factory, dbName, atTarget);
    await service.load(villageBrokeWorld.worldId);
    const drainedCurrency = await service.execute({
      commandId: 'cmd-rej-village-drain',
      actorId,
      expectedRevision: 0,
      kind: 'transfer_resources',
      payload: {
        actingCharacterId: actorId,
        sourceAccountId: accountIdOf(S1, CURRENCY),
        destinationAccountId: accountIdOf(S2, CURRENCY),
        resourceId: CURRENCY,
        quantity: 15,
      },
    });
    expect(drainedCurrency.status).toBe('applied');
    await expectRejectedCommand(service, villageBrokeWorld.worldId, {
      commandId: 'cmd-rej-village-broke',
      actorId,
      expectedRevision: 1,
      kind: 'found_village',
      payload: { actingCharacterId: actorId, parentSettlementId: S1, provinceId: RIVER_CROSSING, governorCharacterId: validGovernor },
    }, 'INSUFFICIENT_STOCK');

    const cooldownWorld = await saveStaged(factory, dbName, stage(atTarget, (draft) => {
      draft.civics.lastVillageFoundedMonthIndex = 0;
    }));
    await expectRejectedCommand(service, cooldownWorld.worldId, {
      commandId: 'cmd-rej-village-cooldown',
      actorId,
      expectedRevision: 0,
      kind: 'found_village',
      payload: { actingCharacterId: actorId, parentSettlementId: S1, provinceId: RIVER_CROSSING, governorCharacterId: validGovernor },
    }, 'FOUNDING_COOLDOWN');

    const oneVillage = withVillages(atTarget, [{ serial: 1, parentSettlementId: S1, provinceId: RIVER_CROSSING }]);
    const provinceCapGovernor = eligibleGovernor(oneVillage, S1, RIVER_CROSSING);
    const provinceCapWorld = await saveStaged(factory, dbName, oneVillage);
    await expectRejectedCommand(service, provinceCapWorld.worldId, {
      commandId: 'cmd-rej-village-province-cap',
      actorId,
      expectedRevision: 0,
      kind: 'found_village',
      payload: { actingCharacterId: actorId, parentSettlementId: S1, provinceId: RIVER_CROSSING, governorCharacterId: provinceCapGovernor },
    }, 'PROVINCE_SETTLEMENT_CAP');

    const fourVillages = withVillages(atTarget, [
      { serial: 1, parentSettlementId: S1, provinceId: RIVER_CROSSING },
      { serial: 2, parentSettlementId: S1, provinceId: 'shinobi-m1:location-training-ground' },
      { serial: 3, parentSettlementId: S1, provinceId: 'shinobi-m3:province-p4' },
      { serial: 4, parentSettlementId: S1, provinceId: 'shinobi-m3:province-p5' },
    ]);
    const capGovernor = eligibleGovernor(fourVillages, S1, RIVER_CROSSING);
    const capWorld = await saveStaged(factory, dbName, fourVillages);
    await expectRejectedCommand(service, capWorld.worldId, {
      commandId: 'cmd-rej-village-cap',
      actorId,
      expectedRevision: 0,
      kind: 'found_village',
      payload: { actingCharacterId: actorId, parentSettlementId: S1, provinceId: RIVER_CROSSING, governorCharacterId: capGovernor },
    }, 'SETTLEMENT_CAP');

    const lowPopulationWorld = await saveStaged(factory, dbName, stage(atTarget, (draft) => {
      settlement(draft, S1).population = 500;
      settlement(draft, S2).population = 1_500;
    }));
    await expectRejectedCommand(service, lowPopulationWorld.worldId, {
      commandId: 'cmd-rej-village-pop',
      actorId,
      expectedRevision: 0,
      kind: 'found_village',
      payload: { actingCharacterId: actorId, parentSettlementId: S1, provinceId: RIVER_CROSSING, governorCharacterId: validGovernor },
    }, 'FOUNDING_POPULATION_TOO_LOW');

    // declare_war: NOT_NATION_RULER, NATION_AT_WAR, WAR_TRUCE_ACTIVE, NATIONS_NOT_ADJACENT, INSUFFICIENT_STOCK
    const notRulerWorld = await saveStaged(factory, dbName, replacementNonRuler(base, actorId));
    await expectRejectedCommand(service, notRulerWorld.worldId, {
      commandId: 'cmd-rej-war-not-ruler',
      actorId: controlledId(notRulerWorld),
      expectedRevision: 0,
      kind: 'declare_war',
      payload: { actingCharacterId: controlledId(notRulerWorld), targetNationId: NATION_2 },
    }, 'NOT_NATION_RULER');

    const atWarWorld = await saveStaged(factory, dbName, withWar(base, 0, 0));
    await expectRejectedCommand(service, atWarWorld.worldId, {
      commandId: 'cmd-rej-war-at-war',
      actorId,
      expectedRevision: 0,
      kind: 'declare_war',
      payload: { actingCharacterId: actorId, targetNationId: NATION_2 },
    }, 'NATION_AT_WAR');

    const truceWorld = await saveStaged(factory, dbName, stage(base, (draft) => {
      draft.civics.truces.push({ nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: 12 });
    }));
    await expectRejectedCommand(service, truceWorld.worldId, {
      commandId: 'cmd-rej-war-truce',
      actorId,
      expectedRevision: 0,
      kind: 'declare_war',
      payload: { actingCharacterId: actorId, targetNationId: NATION_2 },
    }, 'WAR_TRUCE_ACTIVE');

    const nonAdjacentWorld = await saveStaged(factory, dbName, stage(base, (draft) => {
      const nation1 = draft.civics.nations.find((nation) => nation.nationId === NATION_1)!;
      const nation2 = draft.civics.nations.find((nation) => nation.nationId === NATION_2)!;
      nation1.memberSettlementIds = [S1, 'shinobi-m3:settlement-s3'].sort(compareStableIds);
      nation1.capitalSettlementId = S1;
      nation2.memberSettlementIds = [S2, 'shinobi-m3:settlement-s4'].sort(compareStableIds);
      nation2.capitalSettlementId = S2;
      draft.civics.nations.push({
        nationId: NATION_3,
        capitalSettlementId: S5,
        memberSettlementIds: [S5, S6].sort(compareStableIds),
        rulingClanId: 'shinobi-m5:clan-1',
        legitimacyBP: 6_000,
        lastKnownRulerId: null,
        vacantMonths: 0,
        foundedMonthIndex: 0,
        lastSecessionMonthIndex: null,
      });
      draft.civics.nextNationSerial = 4;
    }));
    await expectRejectedCommand(service, nonAdjacentWorld.worldId, {
      commandId: 'cmd-rej-war-adjacency',
      actorId,
      expectedRevision: 0,
      kind: 'declare_war',
      payload: { actingCharacterId: actorId, targetNationId: NATION_3 },
    }, 'NATIONS_NOT_ADJACENT');

    const warBrokeWorld = await saveStaged(factory, dbName, base);
    await service.load(warBrokeWorld.worldId);
    const drainedWarFood = await service.execute({
      commandId: 'cmd-rej-war-drain-food',
      actorId,
      expectedRevision: 0,
      kind: 'transfer_resources',
      payload: {
        actingCharacterId: actorId,
        sourceAccountId: accountIdOf(S1, FOOD),
        destinationAccountId: accountIdOf(S6, FOOD),
        resourceId: FOOD,
        quantity: 30,
      },
    });
    expect(drainedWarFood.status).toBe('applied');
    await expectRejectedCommand(service, warBrokeWorld.worldId, {
      commandId: 'cmd-rej-war-food',
      actorId,
      expectedRevision: 1,
      kind: 'declare_war',
      payload: { actingCharacterId: actorId, targetNationId: NATION_2 },
    }, 'INSUFFICIENT_STOCK');
    const drainedWarMats = await service.execute({
      commandId: 'cmd-rej-war-drain-mats',
      actorId,
      expectedRevision: 1,
      kind: 'transfer_resources',
      payload: {
        actingCharacterId: actorId,
        sourceAccountId: accountIdOf(S1, MATERIALS),
        destinationAccountId: accountIdOf(S6, MATERIALS),
        resourceId: MATERIALS,
        quantity: 4,
      },
    });
    expect(drainedWarMats.status).toBe('applied');
    await expectRejectedCommand(service, warBrokeWorld.worldId, {
      commandId: 'cmd-rej-war-mats',
      actorId,
      expectedRevision: 2,
      kind: 'declare_war',
      payload: { actingCharacterId: actorId, targetNationId: NATION_2 },
    }, 'INSUFFICIENT_STOCK');

    // propose_peace: WAR_NOT_FOUND, NOT_NATION_RULER, PEACE_REFUSED
    const peaceWorld = await saveStaged(factory, dbName, base);
    await expectRejectedCommand(service, peaceWorld.worldId, {
      commandId: 'cmd-rej-peace-missing',
      actorId,
      expectedRevision: 0,
      kind: 'propose_peace',
      payload: { actingCharacterId: actorId, warId: formatSequenceId('war', 1) },
    }, 'WAR_NOT_FOUND');

    const peaceAtWar = withWar(base, 1, 0);
    const peaceNotRulerWorld = await saveStaged(factory, dbName, replacementNonRuler(peaceAtWar, actorId));
    await expectRejectedCommand(service, peaceNotRulerWorld.worldId, {
      commandId: 'cmd-rej-peace-not-ruler',
      actorId: controlledId(peaceNotRulerWorld),
      expectedRevision: 0,
      kind: 'propose_peace',
      payload: { actingCharacterId: controlledId(peaceNotRulerWorld), warId: formatSequenceId('war', 1) },
    }, 'NOT_NATION_RULER');

    const defenderLeader = base.politics.clans.find((clan) => clan.clanId === 'shinobi-m3:clan-s4-s6')!.leaderCharacterId!;
    const peaceRefusedWorld = await saveStaged(factory, dbName, stage(peaceAtWar, (draft) => {
      draft.politics.controlledCharacterId = defenderLeader;
    }));
    await expectRejectedCommand(service, peaceRefusedWorld.worldId, {
      commandId: 'cmd-rej-peace-refused',
      actorId: String(defenderLeader),
      expectedRevision: 0,
      kind: 'propose_peace',
      payload: { actingCharacterId: String(defenderLeader), warId: formatSequenceId('war', 1) },
    }, 'PEACE_REFUSED');

    service.close();
  });
});

describe('M6 engine worker service: advance, cancel and persistence', () => {
  it('advances N months one revision per month with progress and persists the same hash as an uninterrupted run', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-service-advance';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m6-service-advance');
    const actorId = controlledId(created);
    const progress: M6AdvanceProgress[] = [];
    const result = await service.advance(advanceCommand(actorId, 0, 'cmd-m6-advance-2', 2), (entry) => {
      progress.push(entry);
    });
    expect(result).toMatchObject({ status: 'applied', commandId: 'cmd-m6-advance-2', revision: 2, duplicate: false });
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

    const duplicate = await service.advance(advanceCommand(actorId, 0, 'cmd-m6-advance-2', 2));
    expect(duplicate).toEqual({ status: 'duplicate', commandId: 'cmd-m6-advance-2', revision: 2, duplicate: true });
    const stale = await service.advance(advanceCommand(actorId, 0, 'cmd-m6-advance-stale', 1));
    expect(stale).toMatchObject({ status: 'rejected', code: 'STALE_REVISION', revision: 2 });

    const reopened = serviceOn(factory, dbName);
    const reloaded = await reopened.load(created.worldId);
    expect(hashCanonical(reloaded)).toBe(hashCanonical(stored));
    expect(reloaded.clock.monthIndex).toBe(2);
    service.close();
    reopened.close();
  });

  it('cancels an advance at a month boundary without a partial month, resumes after reload and rejects changed payloads', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-service-cancel';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m6-service-cancel');
    const actorId = controlledId(created);
    const progress: M6AdvanceProgress[] = [];
    const cancelled = await service.advance(
      advanceCommand(actorId, 0, 'cmd-m6-advance-cancel', 3),
      async (entry) => {
        progress.push(entry);
        if (entry.completedMonths === 1) {
          await expect(service.handle({ type: 'cancel', commandId: 'cmd-m6-advance-cancel' })).resolves.toBe(true);
        }
      },
    );
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      commandId: 'cmd-m6-advance-cancel',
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

    const resumedService = serviceOn(factory, dbName);
    const loaded = await resumedService.load(created.worldId);
    expect(hashCanonical(loaded)).toBe(cancelledHash);
    const rawBefore = await readStoreRecords(factory, dbName, 'm6Worlds');

    const changedFewer = await resumedService.advance(advanceCommand(actorId, 1, 'cmd-m6-advance-cancel', 2));
    expect(changedFewer).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED', revision: 1 });
    const changedMore = await resumedService.advance(advanceCommand(actorId, 1, 'cmd-m6-advance-cancel', 4));
    expect(changedMore).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED', revision: 1 });
    const changedPolicy = await resumedService.advance(advanceCommand(actorId, 1, 'cmd-m6-advance-cancel', 3, 'important-events'));
    expect(changedPolicy).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED', revision: 1 });
    expect(await readStoreRecords(factory, dbName, 'm6Worlds')).toEqual(rawBefore);

    const resumeProgress: M6AdvanceProgress[] = [];
    const resumed = await resumedService.advance(
      advanceCommand(actorId, 1, 'cmd-m6-advance-cancel', 3),
      (entry) => { resumeProgress.push(entry); },
    );
    expect(resumed).toMatchObject({ status: 'applied', revision: 3 });
    expect(resumeProgress.map((entry) => entry.completedMonths)).toEqual([2, 3]);
    const finalState = await resumedService.load(created.worldId);
    expect(finalState.clock.monthIndex).toBe(3);

    const reference = serviceOn(new IDBFactory(), 'm6-service-cancel-reference');
    const referenceWorld = await reference.create('m6-service-cancel');
    const referenceResult = await reference.advance(advanceCommand(controlledId(referenceWorld), 0, 'cmd-m6-advance-cancel-ref', 3));
    expect(referenceResult.status).toBe('applied');
    const referenceState = await reference.load(referenceWorld.worldId);
    expect(finalState.revision).toBe(3);
    // Different outer command ids change the recorded command ids, so compare the
    // deterministic world clock/revision path rather than the raw commandLog bytes.
    expect(finalState.clock.monthIndex).toBe(referenceState.clock.monthIndex);
    expect(finalState.revision).toBe(referenceState.revision);
    expect(hashCanonical(finalState.civics)).toBe(hashCanonical(referenceState.civics));
    resumedService.close();
    reference.close();
  });

  it('serializes concurrent mutations so stale revision and duplicate command semantics survive the queue', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-service-serialized';
    const service = serviceOn(factory, dbName);
    const world = await saveStaged(factory, dbName, fresh('m6-service-serialized'));
    await service.load(world.worldId);
    const actorId = controlledId(world);
    const payload = { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY };
    const [first, second, third] = await Promise.all([
      service.execute({ commandId: 'cmd-serial-1', actorId, expectedRevision: 0, kind: 'found_institution', payload }),
      service.execute({ commandId: 'cmd-serial-2', actorId, expectedRevision: 0, kind: 'found_institution', payload: { ...payload, blueprintId: BLUEPRINT_WORKSHOP } }),
      service.execute({ commandId: 'cmd-serial-1', actorId, expectedRevision: 0, kind: 'found_institution', payload }),
    ]);
    expect(first).toMatchObject({ status: 'applied', revision: 1 });
    expect(second).toMatchObject({ status: 'rejected', code: 'STALE_REVISION', revision: 1 });
    expect(third).toMatchObject({ status: 'duplicate', commandId: 'cmd-serial-1', revision: 1, duplicate: true });
    const after = await service.load(world.worldId);
    expect(after.revision).toBe(1);
    expect(after.civics.institutions).toHaveLength(1);
    service.close();
  });

  it('round-trips save/load/export/import through m6Store, m6Archive and fake-indexeddb preserving hash and civics', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-service-roundtrip';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m6-service-roundtrip');
    const actorId = controlledId(created);
    const applied = await service.execute({
      commandId: 'cmd-rt-fi',
      actorId,
      expectedRevision: 0,
      kind: 'found_institution',
      payload: { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY },
    });
    expect(applied.status).toBe('applied');
    const expected = await service.load(created.worldId);
    const exported = await service.exportPortable(created.worldId);
    expect(typeof exported).toBe('string');
    service.close();

    const reopened = serviceOn(factory, dbName);
    const loaded = await reopened.load(created.worldId);
    expect(hashCanonical(loaded)).toBe(hashCanonical(expected));
    expect(loaded.civics).toEqual(expected.civics);
    expect(loaded.revision).toBe(1);

    const target = serviceOn(new IDBFactory(), 'm6-service-roundtrip-target');
    const imported = await target.importPortable(exported);
    assertValid(imported);
    expect(hashCanonical(imported)).toBe(hashCanonical(expected));
    expect(imported.civics).toEqual(expected.civics);
    const importedAgain = await target.importPortable(exported);
    expect(hashCanonical(importedAgain)).toBe(hashCanonical(expected));
    reopened.close();
    target.close();
  });

  it('migrates a stored M5 world through migrateStored: idempotent, source bytes preserved, conflict on changed source', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const m5World = createM5World({ seed: 'm6-service-m5-stored', registry: M5_REGISTRY });
    const m5Store = openM5SaveStore({ indexedDB: factory, now: () => 10 });
    await m5Store.save(m5World, m5World.events, M5_REGISTRY, { expectedPreviousRevision: null });
    m5Store.close();
    const m5Before = await readStoreRecords(factory, 'shinobi-chronicles-m5', 'm5Worlds');

    const service = serviceOn(factory, 'm6-service-m5-target');
    await expectServiceError(service.migrateStored('missing-m5-world'), 'NOT_FOUND');
    const migrated = await service.migrateStored(m5World.worldId);
    assertValid(migrated);
    expect(migrated.engineVersion).toBe('0.8.0');
    expect(migrated.schemaVersion).toBe(8);
    expect(migrated.worldId).not.toBe(m5World.worldId);
    expect(migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(migrated.civics.nations).toHaveLength(2);
    expect(migrated.civics.knowledge).toHaveLength(12);
    expect(migrated.civics.knowledge.filter((entry) => entry.status === 'known')).toHaveLength(4);
    expect(await readStoreRecords(factory, 'shinobi-chronicles-m5', 'm5Worlds')).toEqual(m5Before);

    const again = await service.migrateStored(m5World.worldId);
    expect(again.worldId).toBe(migrated.worldId);
    expect(hashCanonical(again)).toBe(hashCanonical(migrated));

    const reopened = serviceOn(factory, 'm6-service-m5-target');
    const reloaded = await reopened.load(migrated.worldId);
    expect(hashCanonical(reloaded)).toBe(hashCanonical(migrated));
    expect(reloaded.civics).toEqual(migrated.civics);
    const nations = queryValue(await reopened.query({ kind: 'list_nations' }), 'list_nations');
    expect(nations).toHaveLength(2);

    const m5Worker = new M5EngineService({
      store: openM5SaveStore({ indexedDB: factory, dbName: 'shinobi-chronicles-m5', now: () => 10 }),
      registry: M5_REGISTRY,
    });
    await m5Worker.load(m5World.worldId);
    const actorId = String(m5World.politics.controlledCharacterId);
    const mutation = await m5Worker.execute({
      commandId: 'cmd-m5-mutate-source',
      actorId,
      expectedRevision: 0,
      kind: 'set_sandbox_settings',
      payload: { actingCharacterId: actorId, lifespanScaleBp: 2_500 },
    });
    expect(mutation.status).toBe('applied');
    m5Worker.close();

    await expectServiceError(service.migrateStored(m5World.worldId), 'MIGRATION_CONFLICT');
    service.close();
    reopened.close();
  });

  it('migrates portable M5/M0/M2 sources through importPortable, keeps idempotency/conflict and rejects bad input', { timeout: 120_000 }, async () => {
    // M5 portable -> M6 migration
    const m5Factory = new IDBFactory();
    const m5World = createM5World({ seed: 'm6-service-m5-portable', registry: M5_REGISTRY });
    const m5Store = openM5SaveStore({ indexedDB: m5Factory, now: () => 10 });
    await m5Store.save(m5World, m5World.events, M5_REGISTRY, { expectedPreviousRevision: null });
    const m5Loaded = await m5Store.loadM5(m5World.worldId, M5_REGISTRY);
    expect(m5Loaded.status).toBe('loaded');
    if (m5Loaded.status !== 'loaded') return;
    const m5Text = await m5Store.exportPortableArchive(m5World.worldId, M5_REGISTRY, 123);
    m5Store.close();
    const expectedM5 = migrateM5WorldToM6(m5Loaded.state, m5Loaded.history.events, { registry: REGISTRY }).state;

    const service = serviceOn(new IDBFactory(), 'm6-service-portable-target');
    const importedM5 = await service.importPortable(m5Text);
    assertValid(importedM5);
    expect(hashCanonical(importedM5)).toBe(hashCanonical(expectedM5));
    expect(importedM5.schemaVersion).toBe(8);
    expect(importedM5.engineVersion).toBe('0.8.0');
    expect(importedM5.civics).toEqual(expectedM5.civics);
    const importedM5Again = await service.importPortable(m5Text);
    expect(hashCanonical(importedM5Again)).toBe(hashCanonical(importedM5));

    // Changed M5 source with the same source world id conflicts.
    const m5Worker = new M5EngineService({
      store: openM5SaveStore({ indexedDB: m5Factory, dbName: 'shinobi-chronicles-m5', now: () => 10 }),
      registry: M5_REGISTRY,
    });
    await m5Worker.load(m5World.worldId);
    const m5Actor = String(m5World.politics.controlledCharacterId);
    const mutation = await m5Worker.execute({
      commandId: 'cmd-m5-portable-mutate',
      actorId: m5Actor,
      expectedRevision: 0,
      kind: 'set_sandbox_settings',
      payload: { actingCharacterId: m5Actor, lifespanScaleBp: 2_500 },
    });
    expect(mutation.status).toBe('applied');
    m5Worker.close();
    const m5ChangedStore = openM5SaveStore({ indexedDB: m5Factory, now: () => 10 });
    const changedText = await m5ChangedStore.exportPortableArchive(m5World.worldId, M5_REGISTRY, 124);
    m5ChangedStore.close();
    await expectServiceError(service.importPortable(changedText), 'MIGRATION_CONFLICT');

    // M0 fixture chain
    const m0Raw = readFileSync(new URL('../fixtures/m0-v1-save.json', import.meta.url), 'utf8');
    const expectedM0 = migrateM0ArchiveToM6(JSON.parse(m0Raw), { registry: REGISTRY }).state;
    const importedM0 = await service.importPortable(m0Raw);
    assertValid(importedM0);
    expect(hashCanonical(importedM0)).toBe(hashCanonical(expectedM0));
    expect(importedM0.civics.nations).toHaveLength(2);
    expect(importedM0.civics.knowledge).toHaveLength(12);

    // M2 portable chain
    const m2State = createWorld({ seed: 'm6-service-m2-portable', registry: createM1Registry() });
    const m2Text = serializePortableArchive(createPortableArchive(m2State, 123, m2State.events));
    const expectedM2 = migrateM2SourceToM6(parseM2PortableSource(m2Text), { registry: REGISTRY }).state;
    const importedM2 = await service.importPortable(m2Text);
    assertValid(importedM2);
    expect(hashCanonical(importedM2)).toBe(hashCanonical(expectedM2));

    // Error mapping leaves stored worlds untouched
    const before = await service.listStored();
    await expectServiceError(service.importPortable('{not json'), 'IMPORT_INVALID_JSON');
    await expectServiceError(service.importPortable('{"format":"nope"}'), 'IMPORT_INVALID_FORMAT');
    await expectServiceError(service.importPortable('{"format":"shinobi-chronicles-save","formatVersion":1,"engineVersion":"9.9.9","state":{}}'), 'IMPORT_INCOMPATIBLE');
    expect(await service.listStored()).toEqual(before);
    service.close();
  });

  it('isolates stored worlds across create/load/listStored and reopens them through a new service instance', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm6-service-isolation';
    const service = serviceOn(factory, dbName);
    const first = await service.create('m6-service-isolation-a');
    const second = await service.create('m6-service-isolation-b');
    expect(first.worldId).not.toBe(second.worldId);
    const actorId = controlledId(first);
    await service.load(first.worldId);
    const applied = await service.execute({
      commandId: 'cmd-iso-fi',
      actorId,
      expectedRevision: 0,
      kind: 'found_institution',
      payload: { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY },
    });
    expect(applied.status).toBe('applied');
    const listed = await service.listStored();
    expect(listed.find((item) => item.worldId === first.worldId)?.revision).toBe(1);
    expect(listed.find((item) => item.worldId === second.worldId)?.revision).toBe(0);
    service.close();

    const reopened = serviceOn(factory, dbName);
    const loadedA = await reopened.load(first.worldId);
    expect(loadedA.revision).toBe(1);
    const loadedB = await reopened.load(second.worldId);
    expect(loadedB.revision).toBe(0);
    expect(loadedB.civics.institutions).toEqual([]);
    const listedAfter = await reopened.listStored();
    expect(listedAfter).toHaveLength(2);
    reopened.close();
  });
});
