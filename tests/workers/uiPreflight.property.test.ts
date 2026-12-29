import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { M5_PROVINCE_IDS } from '../../src/simulation/core/m5Types';
import { hashM6WorldState } from '../../src/simulation/core/m6State';
import type { M6ArchiveEvent, M6WorldState } from '../../src/simulation/core/m6Types';
import { openM6SaveStore, type M6SaveStore } from '../../src/persistence/m6Store';
import { M6EngineService } from '../../src/workers/m6EngineService';

const REGISTRY = createM6ContentRegistry();
const NOW = () => 1_000;
const SEED = 'm11-preflight-property';

type StoreWrite = 'save' | 'installPortableArchive' | 'migrateStoredM5World' | 'migratePortableM5World';

/** Delegates every method to a real M6SaveStore and records every mutating call. */
function countingStore(backing: M6SaveStore): { store: M6SaveStore; writes: StoreWrite[] } {
  const writes: StoreWrite[] = [];
  const store: M6SaveStore = {
    save: (...args) => {
      writes.push('save');
      return backing.save(...args);
    },
    loadM6: (...args) => backing.loadM6(...args),
    readArchivedEvents: (...args) => backing.readArchivedEvents(...args),
    listWorlds: (...args) => backing.listWorlds(...args),
    exportPortableArchive: (...args) => backing.exportPortableArchive(...args),
    installPortableArchive: (...args) => {
      writes.push('installPortableArchive');
      return backing.installPortableArchive(...args);
    },
    migrateStoredM5World: (...args) => {
      writes.push('migrateStoredM5World');
      return backing.migrateStoredM5World(...args);
    },
    migratePortableM5World: (...args) => {
      writes.push('migratePortableM5World');
      return backing.migratePortableM5World(...args);
    },
    close: () => backing.close(),
  };
  return { store, writes };
}

function loadedOf(result: Awaited<ReturnType<M6SaveStore['loadM6']>>): {
  state: M6WorldState;
  history: readonly M6ArchiveEvent[];
} {
  if (result.status !== 'loaded' && result.status !== 'recovered') {
    throw new Error(`expected a loaded world, got ${result.status}`);
  }
  return { state: result.state, history: result.history.events };
}

const sandboxScale = fc.oneof(
  fc.constant(10_000),
  fc.constant(5_000),
  fc.constant(20_000),
  fc.integer({ min: 5_000, max: 20_000 }),
);

type StepSpec =
  | { readonly kind: 'set_sandbox_settings'; readonly scale: number }
  | { readonly kind: 'set_focus'; readonly pick: number | null }
  | { readonly kind: 'start_training'; readonly pick: number }
  | { readonly kind: 'start_free_travel'; readonly pick: number }
  | { readonly kind: 'accept_contract'; readonly pick: number }
  | { readonly kind: 'junk' };

const stepSpec: fc.Arbitrary<StepSpec> = fc.oneof(
  sandboxScale.map((scale): StepSpec => ({ kind: 'set_sandbox_settings', scale })),
  fc.option(fc.integer({ min: 0, max: 255 }), { nil: null })
    .map((pick): StepSpec => ({ kind: 'set_focus', pick })),
  fc.integer({ min: 0, max: 255 }).map((pick): StepSpec => ({ kind: 'start_training', pick })),
  fc.integer({ min: 0, max: 255 }).map((pick): StepSpec => ({ kind: 'start_free_travel', pick })),
  fc.integer({ min: 0, max: 255 }).map((pick): StepSpec => ({ kind: 'accept_contract', pick })),
  fc.constant<StepSpec>({ kind: 'junk' }),
);

function buildCommand(spec: StepSpec, state: M6WorldState, commandId: string): unknown {
  const actorId = state.politics.controlledCharacterId ?? state.characters[0]!.characterId;
  const characterAt = (pick: number): string =>
    state.characters[pick % state.characters.length]!.characterId;
  const base = { commandId, actorId, expectedRevision: state.revision };
  if (spec.kind === 'set_sandbox_settings') {
    return {
      ...base,
      kind: 'set_sandbox_settings',
      payload: { actingCharacterId: actorId, lifespanScaleBp: spec.scale },
    };
  }
  if (spec.kind === 'set_focus') {
    return {
      ...base,
      kind: 'set_focus',
      payload: { characterId: spec.pick === null ? null : characterAt(spec.pick) },
    };
  }
  if (spec.kind === 'start_training') {
    const skillIds = Object.keys(state.characters[0]!.skills);
    const skillId = skillIds.length === 0
      ? 'shinobi-m5:skill-missing'
      : skillIds[spec.pick % skillIds.length]!;
    return {
      ...base,
      kind: 'start_training',
      payload: { actingCharacterId: actorId, skillId },
    };
  }
  if (spec.kind === 'start_free_travel') {
    const destinationProvinceId = M5_PROVINCE_IDS[spec.pick % M5_PROVINCE_IDS.length]!;
    return {
      ...base,
      kind: 'start_free_travel',
      payload: { actingCharacterId: actorId, destinationProvinceId },
    };
  }
  if (spec.kind === 'accept_contract') {
    const contractId = state.contracts.length === 0
      ? 'contract_missing'
      : state.contracts[spec.pick % state.contracts.length]!.contractId;
    return {
      ...base,
      kind: 'accept_contract',
      payload: { actingCharacterId: actorId, contractId },
    };
  }
  return { ...base, kind: 'bogus_command_kind' };
}

describe('M6EngineService.preflight fast-check properties', () => {
  it('preflight is read-only: state, history, RNG, storage writes and later executions are unchanged and accept/reject agrees with execute', { timeout: 180_000 }, async () => {
    const factoryA = new IDBFactory();
    const factoryB = new IDBFactory();
    const backingA = openM6SaveStore({ indexedDB: factoryA, now: NOW, dbName: 'm6-preflight-a' });
    const backingB = openM6SaveStore({ indexedDB: factoryB, now: NOW, dbName: 'm6-preflight-b' });
    const { store: countedA, writes } = countingStore(backingA);
    const serviceA = new M6EngineService({ store: countedA, registry: REGISTRY });
    const serviceB = new M6EngineService({ store: backingB, registry: REGISTRY });
    const createdA = await serviceA.create(SEED) as M6WorldState;
    const createdB = await serviceB.create(SEED) as M6WorldState;
    expect(createdA.worldId).toBe(createdB.worldId);
    expect(hashM6WorldState(createdA)).toBe(hashM6WorldState(createdB));

    // Writes from create are settled before the property body starts.
    let commandSeq = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(stepSpec, { minLength: 1, maxLength: 3 }),
        fc.array(fc.stringMatching(/^[0-9a-f]{8}$/), { minLength: 3, maxLength: 3 }),
        async (steps, tokens) => {
          for (let index = 0; index < steps.length; index += 1) {
            const step = steps[index]!;
            const before = loadedOf(await backingA.loadM6(createdA.worldId, REGISTRY));
            const beforeHash = hashM6WorldState(before.state);
            const beforeHistory = canonicalJson(before.history);
            const beforeRng = canonicalJson(before.state.rng);
            const writesBefore = writes.length;
            commandSeq += 1;
            const commandId = `cmd-pf-${tokens[index] ?? 'deadbeef'}-${commandSeq}`;
            const command = buildCommand(step, before.state, commandId);

            const preflight = await serviceA.preflight(command);

            const afterPreflight = loadedOf(await backingA.loadM6(createdA.worldId, REGISTRY));
            expect(hashM6WorldState(afterPreflight.state)).toBe(beforeHash);
            expect(canonicalJson(afterPreflight.history)).toBe(beforeHistory);
            expect(canonicalJson(afterPreflight.state.rng)).toBe(beforeRng);
            expect(writes.length).toBe(writesBefore);
            expect(preflight.scope).toEqual({
              engine: 'm6',
              worldId: createdA.worldId,
              branchId: 'main',
            });
            expect(preflight.revision).toBe(before.state.revision);

            // The in-memory presentation source must still match the stored head
            // (a mutation of the live state object would surface as STALE_HEAD).
            const snapshot = await serviceA.readPresentationSource();
            expect(snapshot.status).toBe('ok');
            if (snapshot.status !== 'ok') throw new Error('expected ok presentation source');
            expect(hashM6WorldState(snapshot.state)).toBe(beforeHash);
            expect(canonicalJson(snapshot.history)).toBe(beforeHistory);
            expect(canonicalJson(snapshot.state.rng)).toBe(beforeRng);
            expect(snapshot.revision).toBe(before.state.revision);
            expect(writes.length).toBe(writesBefore);

            const executedA = await serviceA.execute(command);
            const executedB = await serviceB.execute(command);
            expect(executedA).toEqual(executedB);
            if (executedA.status === 'rejected') {
              expect(preflight.status).toBe('rejected');
              expect(preflight.code).toBe(executedA.code);
            } else {
              expect(preflight.status).toBe('allowed');
              expect(preflight.code).toBeNull();
            }
          }

          const finalA = loadedOf(await backingA.loadM6(createdA.worldId, REGISTRY));
          const finalB = loadedOf(await backingB.loadM6(createdB.worldId, REGISTRY));
          expect(hashM6WorldState(finalA.state)).toBe(hashM6WorldState(finalB.state));
          expect(canonicalJson(finalA.history)).toBe(canonicalJson(finalB.history));
        },
      ),
      { numRuns: 8, seed: 20261228 },
    );
    backingA.close();
    backingB.close();
  });
});
