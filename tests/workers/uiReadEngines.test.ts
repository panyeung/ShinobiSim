import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { M6_UI_BRANCH_ID, M6EngineService } from '../../src/workers/m6EngineService';
import { M9EngineService } from '../../src/workers/m9EngineService';
import type { M9AdvanceCommand } from '../../src/workers/m9Protocol';
import { openM6SaveStore } from '../../src/persistence/m6Store';
import { openM9SaveStore } from '../../src/persistence/m9Store';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import type { M9WorldState } from '../../src/simulation/core/m9Types';
import {
  projectChronicle,
  projectDashboard,
  projectPeople,
  projectPerson,
  projectWorld,
  validateUiReadValue,
  type UiReadArchiveEvent,
  type UiReadSource,
  type UiReadSourceState,
} from '../../src/workers/uiReadQueries';
import { UiM9EngineService } from '../../src/workers/uiM9EngineService';
import {
  UI_READ_PROTOCOL,
  parseUiReadResponse,
  type UiReadResponse,
} from '../../src/workers/uiReadProtocol';

const NOW = () => 1_000;
const M6_REGISTRY = createM6ContentRegistry();

function m9Advance(actorId: string, expectedRevision: number, commandId: string, months = 1): M9AdvanceCommand {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  } as M9AdvanceCommand;
}

async function loadM9Source(seed = 'm11-read-a09'): Promise<{
  source: UiReadSource<M9WorldState>;
  uiService: UiM9EngineService;
  store: ReturnType<typeof openM9SaveStore>;
}> {
  const store = openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  const service = new M9EngineService({ store, now: NOW });
  const created = await service.create(seed) as M9WorldState;
  const actor = created.politics.controlledCharacterId!;
  const advanced = await service.advance(m9Advance(actor, created.revision, `cmd-${seed}`, 1));
  expect(advanced.status).toBe('applied');
  const result = await service.readPresentationSource();
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') throw new Error('expected ok M9 presentation source');
  return {
    source: {
      scope: result.scope,
      revision: result.revision,
      state: result.state,
      history: result.history,
    },
    uiService: new UiM9EngineService({ service }),
    store,
  };
}

async function loadM6Source(seed = 'm11-read-m6'): Promise<UiReadSource<M6WorldState>> {
  const store = openM6SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  const service = new M6EngineService({ store, registry: M6_REGISTRY });
  await service.create(seed);
  const result = await service.readPresentationSource();
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') throw new Error('expected ok M6 presentation source');
  return {
    scope: result.scope,
    revision: result.revision,
    state: result.state,
    history: result.history,
  };
}

function okValue(response: UiReadResponse): unknown {
  const parsed = parseUiReadResponse(response);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error.message);
  if (!parsed.value.ok) throw new Error(`ui.read.v1 failed: ${parsed.value.error.code} ${parsed.value.error.message}`);
  return parsed.value.value;
}

describe('A09: M9 common projections keep their exact field sets', () => {
  it('dashboard, people, person and chronicle DTOs have the frozen M9 field list', { timeout: 120_000 }, async () => {
    const { source, store } = await loadM9Source();
    const dashboard = projectDashboard(source);
    expect(Object.keys(dashboard)).toEqual([
      'scope', 'revision', 'month', 'controlledCharacterId', 'controlledCharacter',
      'controlledActivityLabel', 'population', 'recentEvents', 'archiveGap',
    ]);
    expect(Object.keys(dashboard.scope)).toEqual(['engine', 'worldId', 'branchId']);
    expect(dashboard.scope.engine).toBe('m9');
    expect(Object.keys(dashboard.population)).toEqual([
      'livingCharacters', 'totalCharacters', 'settlementPopulation',
    ]);
    expect(Object.keys(dashboard.archiveGap)).toEqual([
      'archiveFloor', 'legacyUnavailable', 'complete',
    ]);
    expect(Object.keys(dashboard.controlledCharacter!)).toEqual([
      'characterId', 'name', 'ageMonths', 'lifeStatus', 'locationId', 'locationName',
      'professionId', 'professionLabel', 'health',
    ]);
    expect(Object.keys(dashboard.controlledCharacter!.health)).toEqual([
      'vitality', 'energy', 'injuryCount', 'captive',
    ]);
    expect(Object.keys(dashboard.recentEvents[0]!)).toEqual([
      'eventId', 'sequence', 'month', 'type', 'title', 'detail', 'characterIds',
    ]);

    const people = projectPeople(source, { page: 0, pageSize: 2 });
    expect(Object.keys(people)).toEqual([
      'scope', 'revision', 'page', 'pageSize', 'total', 'hasNext', 'items',
    ]);
    expect(Object.keys(people.items[0]!)).toEqual(Object.keys(dashboard.controlledCharacter!));

    const characterId = source.state.characters[0]!.characterId;
    const person = projectPerson(source, characterId, { developer: true })!;
    expect(Object.keys(person)).toEqual([
      'scope', 'revision', 'characterId', 'name', 'ageMonths', 'lifeStatus', 'deathMonth',
      'deathCause', 'locationId', 'locationName', 'professionId', 'professionLabel',
      'health', 'activityLabel', 'developer',
    ]);
    expect(Object.keys(person.developer!)).toEqual([
      'goalIds', 'genes', 'utility', 'attributes', 'skills', 'aptitudeBP',
    ]);

    const chronicle = projectChronicle(source, { page: 0, pageSize: 2 });
    expect(Object.keys(chronicle)).toEqual([
      'scope', 'revision', 'page', 'pageSize', 'total', 'hasNext', 'monthFrom', 'monthTo',
      'characterId', 'type', 'archiveFloor', 'legacyUnavailable', 'items',
    ]);
    expect(Object.keys(chronicle.items[0]!)).toEqual(Object.keys(dashboard.recentEvents[0]!));
    store.close();
  });

  it('the same four projections accept an M6 source and keep their field sets', { timeout: 120_000 }, async () => {
    const source = await loadM6Source();
    expect(source.scope.engine).toBe('m6');
    const dashboard = projectDashboard(source);
    expect(dashboard.scope).toEqual(source.scope);
    expect(dashboard.month).toBe(source.state.clock.monthIndex);
    expect(dashboard.population.totalCharacters).toBe(source.state.characters.length);
    expect(Object.keys(dashboard)).toEqual([
      'scope', 'revision', 'month', 'controlledCharacterId', 'controlledCharacter',
      'controlledActivityLabel', 'population', 'recentEvents', 'archiveGap',
    ]);
    const people = projectPeople(source, { page: 0, pageSize: 50 });
    expect(people.total).toBe(source.state.characters.length);
    const characterId = source.state.characters[0]!.characterId;
    expect(projectPerson(source, characterId, { developer: false })?.characterId).toBe(characterId);
    const chronicle = projectChronicle(source, { page: 0, pageSize: 50 });
    expect(chronicle.total).toBe(source.history.length);
    expect(chronicle.items).toHaveLength(Math.min(50, source.history.length));
    expect(chronicle.archiveFloor).toBe(source.state.archiveFloorSequence);
    expect(filterEventsByType(source.history, chronicle.items[0]!.type).length).toBeGreaterThan(0);
  });
});

function filterEventsByType(history: readonly UiReadArchiveEvent[], type: string): readonly UiReadArchiveEvent[] {
  return history.filter((event) => event.type === type);
}

describe('ui.read.v1 world kind covers both engines and stays sanitized', () => {
  it('M9 world read strips events/commandLog and derives civics queries only from the shared slice', { timeout: 120_000 }, async () => {
    const { source, uiService, store } = await loadM9Source('m11-read-m9-world');
    const request = {
      protocol: UI_READ_PROTOCOL,
      requestId: 'm9-world-1',
      scope: { engine: 'm9', worldId: source.scope.worldId, branchId: source.scope.branchId },
      kind: 'world',
    };
    const response = await uiService.handleUiRead(request);
    const value = okValue(response) as ReturnType<typeof projectWorld>;
    expect(validateUiReadValue('world', value)).toEqual({ ok: true });
    expect(value.scope).toEqual(source.scope);
    expect(value.revision).toBe(source.revision);
    expect('events' in value.state).toBe(false);
    expect('commandLog' in value.state).toBe(false);
    expect(value.state.rules).toEqual(source.state.rules);
    expect(value.state.origin).toEqual(source.state.origin);
    expect(JSON.stringify(value.state.civics)).toBe(JSON.stringify(source.state.civics));
    expect(value.queries).toEqual(projectWorld(source).queries);

    // Mutating engine-only M9 fields must not change the query rows: the M6
    // query producers depend only on the shared M6/M9 slice.
    const mutated = structuredClone(source.state) as M9WorldState;
    (mutated as unknown as Record<string, unknown>).rules = { tampered: true };
    (mutated as unknown as Record<string, unknown>).supernatural = { tampered: true };
    (mutated as unknown as Record<string, unknown>).origin = 'new';
    (mutated as unknown as Record<string, unknown>).schemaVersion = 999;
    (mutated as unknown as Record<string, unknown>).engineVersion = 'tampered';
    const mutatedSource = { ...source, state: mutated };
    expect(projectWorld(mutatedSource).queries).toEqual(projectWorld(source).queries);
    // Sanitized state still omits history windows while retaining engine state.
    expect('events' in projectWorld(mutatedSource).state).toBe(false);
    store.close();
  });

  it('M6 world read derives queries from the same shared slice', { timeout: 120_000 }, async () => {
    const source = await loadM6Source('m11-read-m6-world');
    const projected = projectWorld(source);
    expect(validateUiReadValue('world', projected)).toEqual({ ok: true });
    expect('events' in projected.state).toBe(false);
    expect('commandLog' in projected.state).toBe(false);
    expect(projected.queries).toEqual(
      projectWorld({ ...source, state: structuredClone(source.state) as M6WorldState }).queries,
    );
    expect(projected.queries.nations.length).toBeGreaterThan(0);
    expect(projected.queries.settlementsCivics.length).toBeGreaterThan(0);
    // Canonical bytes prove nothing in the world projection mutates the source.
    const before = canonicalJson(source.state);
    projectWorld(source);
    projectWorld(source);
    expect(canonicalJson(source.state)).toBe(before);
    expect(M6_UI_BRANCH_ID).toBe('main');
  });

  it('validateUiReadValue fails closed for world and preflight shapes and accepts both engine scopes', () => {
    const state: UiReadSourceState = {
      clock: { monthIndex: 0 },
      politics: { controlledCharacterId: null },
    } as unknown as UiReadSourceState;
    const goodWorld = {
      scope: { engine: 'm6', worldId: 'world_a', branchId: 'main' },
      revision: 1,
      state: { clock: { monthIndex: 0 } },
      queries: { nations: [], settlementsCivics: [], institutions: [], knowledge: [], research: [], wars: [] },
    };
    expect(validateUiReadValue('world', goodWorld)).toEqual({ ok: true });
    expect(validateUiReadValue('world', { ...goodWorld, scope: { ...goodWorld.scope, engine: 'm9' } })).toEqual({ ok: true });
    expect(validateUiReadValue('world', { ...goodWorld, scope: { ...goodWorld.scope, engine: 'm5' } }).ok).toBe(false);
    expect(validateUiReadValue('world', { ...goodWorld, state: { events: [] } }).ok).toBe(false);
    expect(validateUiReadValue('world', { ...goodWorld, state: { commandLog: [] } }).ok).toBe(false);
    expect(validateUiReadValue('world', { ...goodWorld, queries: {} }).ok).toBe(false);
    expect(validateUiReadValue('world', { ...goodWorld, revision: -1 }).ok).toBe(false);

    expect(validateUiReadValue('preflight', { revision: 2, status: 'allowed', code: null, caution: null, odds: { kind: 'none' } })).toEqual({ ok: true });
    expect(validateUiReadValue('preflight', { revision: 2, status: 'rejected', code: 'INVALID_COMMAND', caution: null, odds: { kind: 'none' } })).toEqual({ ok: true });
    expect(validateUiReadValue('preflight', { revision: 2, status: 'allowed', code: 'NOPE', caution: null, odds: { kind: 'none' } }).ok).toBe(false);
    expect(validateUiReadValue('preflight', { revision: 2, status: 'rejected', code: null, caution: null, odds: { kind: 'none' } }).ok).toBe(false);
    expect(validateUiReadValue('preflight', { revision: 2, status: 'maybe', code: null, caution: null, odds: { kind: 'none' } }).ok).toBe(false);
    expect(validateUiReadValue('preflight', { revision: -1, status: 'allowed', code: null, caution: null, odds: { kind: 'none' } }).ok).toBe(false);
    expect(state).toBeDefined();
  });
});
