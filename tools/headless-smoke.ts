import { IDBFactory } from 'fake-indexeddb';

import {
  createArchive,
  parseArchive,
  serializeArchive,
} from '../src/persistence/archive';
import { openSaveStore } from '../src/persistence/store';
import { executeCommand } from '../src/simulation/core/engine';
import { createWorld, hashWorldState } from '../src/simulation/core/state';
import type { WorldState } from '../src/simulation/core/types';

function advance(state: WorldState, commandId: string, months: number): WorldState {
  const outcome = executeCommand(state, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  });
  if (outcome.result.status === 'rejected') {
    throw new Error(`Command ${commandId} was rejected: ${outcome.result.code}`);
  }
  return outcome.state;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rawOpen(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return await new Promise((resolve, reject) => {
    const request = factory.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function main(): Promise<void> {
  const seed = 'm0-headless-smoke';

  const first = advance(createWorld({ seed }), 'smoke-1', 24);
  const second = advance(createWorld({ seed }), 'smoke-1', 24);
  assert(hashWorldState(first) === hashWorldState(second), 'same seed/commands produced different hashes');
  console.log(`PASS determinism seed=${seed} revision=${first.revision} hash=${hashWorldState(first)}`);

  const exported = serializeArchive(createArchive(first, 1_700_000_000_000));
  const imported = parseArchive(exported);
  assert(hashWorldState(imported) === hashWorldState(first), 'archive round-trip changed the state hash');
  console.log(`PASS archive round-trip bytes=${exported.length} revision=${imported.revision}`);

  const factory = new IDBFactory();
  const dbName = `m0-headless-smoke-${Date.now()}`;
  const store = openSaveStore({ indexedDB: factory, dbName, now: () => 1000 });
  await store.save(first);
  const loaded = await store.load(first.worldId);
  assert(loaded.status === 'loaded', `expected a loaded world, got ${loaded.status}`);
  assert(hashWorldState(loaded.state) === hashWorldState(first), 'save/load changed the state hash');
  console.log(`PASS save/load world=${first.worldId} revision=${loaded.revision}`);

  const checkpointHead = advance(first, 'smoke-2', 1);
  const saved = await store.save(checkpointHead);
  assert(saved.checkpointCreated, 'second revision did not create a recovery checkpoint');
  const loadedCheckpoint = await store.load(first.worldId);
  assert(loadedCheckpoint.status === 'loaded', 'checkpoint save did not load as head');

  const raw = await rawOpen(factory, dbName);
  await new Promise<void>((resolve, reject) => {
    const transaction = raw.transaction('worlds', 'readwrite');
    transaction.objectStore('worlds').put({
      worldId: first.worldId,
      revision: 999,
      savedAtEpochMs: 1001,
      archive: { corrupted: true },
    });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });

  const recovered = await store.load(first.worldId);
  assert(recovered.status === 'recovered', `expected recovery, got ${recovered.status}`);
  assert(recovered.revision === first.revision, 'recovered the wrong checkpoint revision');
  assert(recovered.quarantined, 'damaged head was not quarantined');
  const reinstalled = (await store.listWorlds()).find((world) => world.worldId === first.worldId);
  assert(reinstalled?.revision === first.revision, 'recovered checkpoint was not reinstalled as head');
  const reloaded = await store.load(first.worldId);
  assert(reloaded.status === 'loaded', `recovered head did not load, got ${reloaded.status}`);
  assert(hashWorldState(reloaded.state) === hashWorldState(first), 'recovered head changed the state hash');
  console.log(
    `PASS recovery revision=${recovered.revision} quarantined=${recovered.quarantined} reinstalled=${reinstalled.revision}`,
  );
  raw.close();
  store.close();

  console.log('M0 headless smoke PASS');
}

main().catch((error: unknown) => {
  console.error(`M0 headless smoke FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
