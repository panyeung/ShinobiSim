import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { openSaveStore } from '../../src/persistence/store';
import { hashCanonical } from '../../src/simulation/core/hash';
import { executeCommand } from '../../src/simulation/core/engine';
import { createM1Registry } from '../../src/simulation/core/registry';
import { createWorld, hashWorldState } from '../../src/simulation/core/state';
import type { ActorId, WorldState } from '../../src/simulation/core/types';

function apply(state: WorldState, commandId: string, kind: string, payload: unknown): WorldState {
  const outcome = executeCommand(state, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind,
    payload,
  });
  expect(outcome.result.status, outcome.result.status === 'rejected' ? outcome.result.message : undefined)
    .not.toBe('rejected');
  return outcome.state;
}

function generationStats(state: WorldState) {
  const parentageByChild = new Map(state.parentage.map((record) => [record.childId, record.biologicalParentIds]));
  const depthByCharacter = new Map<string, number>();
  const depthOf = (characterId: ActorId): number => {
    const cached = depthByCharacter.get(characterId);
    if (cached !== undefined) return cached;
    const parents = parentageByChild.get(characterId) ?? [];
    const depth = parents.length === 0 ? 0 : Math.max(...parents.map(depthOf)) + 1;
    depthByCharacter.set(characterId, depth);
    return depth;
  };
  return {
    living: state.characters.filter((character) => character.status === 'living').length,
    deceased: state.characters.filter((character) => character.status === 'deceased').length,
    maximumGenerationDepth: Math.max(0, ...state.characters.map((character) => depthOf(character.characterId))),
  };
}

async function runFixedActionStream(persistAndReopen: boolean) {
  const factory = persistAndReopen ? new IDBFactory() : undefined;
  const dbName = 'm2-det-01-resumed';
  const registry = createM1Registry();
  let store = factory ? openSaveStore({ indexedDB: factory, dbName }) : null;
  let state = createWorld({ seed: 'm2-save-resume-fixed', registry });
  const parent = [...state.characters].sort((left, right) => left.birthMonthIndex - right.birthMonthIndex)[0]!;

  state = apply(state, 'm2-det-01-focus', 'set_focus', { characterId: parent.characterId });
  state = apply(state, 'm2-det-01-birth', 'create_birth', {
    templateId: parent.templateId,
    locationId: parent.locationId,
    biologicalParentIds: [parent.characterId],
    socialParentIds: [],
  });
  const completeEvents = structuredClone(state.events);
  await store?.save(state);

  for (let segment = 1; segment <= 3; segment += 1) {
    const outerCommandId = `m2-det-01-advance-${segment}`;
    for (let offset = 0; offset < 600; offset += 10) {
      const previousRevision = state.revision;
      const months = Math.min(10, 600 - offset);
      const outcome = executeCommand(state, {
        commandId: `${outerCommandId}#${offset / 10}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'advance',
        payload: {
          months,
          interruptionPolicy: 'none',
        },
      });
      expect(outcome.result.status, outcome.result.status === 'rejected' ? outcome.result.message : undefined)
        .toBe('applied');
      if (outcome.result.status !== 'applied') throw new Error(`advance failed: ${outcome.result.status}`);
      state = outcome.state;
      completeEvents.push(...outcome.result.events);
      await store?.save(state, { expectedPreviousRevision: previousRevision });
    }

    if (persistAndReopen && segment === 1) {
      store?.close();
      if (!factory) throw new Error('missing IndexedDB factory for persisted run');
      const reopened = openSaveStore({ indexedDB: factory, dbName });
      const loaded = await reopened.load(state.worldId);
      expect(loaded.status).toBe('loaded');
      if (loaded.status !== 'loaded') throw new Error(`reopen failed: ${loaded.status}`);
      state = loaded.state;
      store = reopened;
    }
  }

  const archiveEvents = await store?.readArchivedObjectiveEvents?.(state.worldId);
  if (store) expect(archiveEvents).toEqual(completeEvents);
  const result = {
    stateHash: hashWorldState(state),
    archiveHash: hashCanonical(archiveEvents ?? completeEvents),
    rng: state.rng,
    generationStats: generationStats(state),
  };
  store?.close();
  return result;
}

describe('M2 long-run determinism', () => {
  it('[M2-DET-01] matches an uninterrupted 1,800-month run across save, close, reopen and resume', async () => {
    const uninterrupted = await runFixedActionStream(false);
    const resumed = await runFixedActionStream(true);

    expect(resumed).toEqual(uninterrupted);
  }, 300_000);
});
