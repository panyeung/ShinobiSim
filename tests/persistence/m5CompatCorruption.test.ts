import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';

import { ArchiveError } from '../../src/persistence/archive';
import {
  createM5PortableArchive,
  m5PortableHistoryChecksum,
  parseM5PortableArchive,
  serializeM5PortableArchive,
} from '../../src/persistence/m5Archive';
import { openM5SaveStore } from '../../src/persistence/m5Store';
import { hashCanonical } from '../../src/simulation/core/hash';
import { advanceM5Month } from '../../src/simulation/core/m5Engine';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { M5_OFFICE_PROVINCE_BY_ID, hashM5WorldState } from '../../src/simulation/core/m5State';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { M5RunArchiveTracker } from '../../tools/m5-harness';

const REGISTRY = createM5ContentRegistry();
const OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

type JsonPath = readonly (string | number)[];
type JsonObject = Record<string, unknown>;

interface KeyLocation {
  readonly container: JsonPath;
  readonly key: string;
}

type OperatorId = 'truncate' | 'delete-key' | 'flip-char' | 'number-increment' | 'unknown-event-type';
const OPERATORS: readonly OperatorId[] = [
  'truncate',
  'delete-key',
  'flip-char',
  'number-increment',
  'unknown-event-type',
];

const FLIP_ALPHABET = '0123456789abcdefABCDEF_{}":[]';

let baseText = '';
let baseJson: JsonObject = {};
let baseHash = '';
let baseCanonicalHash = '';
let baseEventCount = 0;
const keyLocations: KeyLocation[] = [];
const numberPaths: JsonPath[] = [];

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneJson(): JsonObject {
  return structuredClone(baseJson);
}

function collectKeyLocations(value: unknown, path: JsonPath, out: KeyLocation[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectKeyLocations(item, [...path, index], out));
    return;
  }
  if (!isRecord(value)) return;
  for (const key of Object.keys(value)) {
    out.push({ container: path, key });
    collectKeyLocations(value[key], [...path, key], out);
  }
}

function collectNumberPaths(value: unknown, path: JsonPath, out: JsonPath[]): void {
  if (typeof value === 'number') {
    out.push(path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectNumberPaths(item, [...path, index], out));
    return;
  }
  if (!isRecord(value)) return;
  for (const key of Object.keys(value)) collectNumberPaths(value[key], [...path, key], out);
}

function getAt(root: unknown, path: JsonPath): unknown {
  let cursor: unknown = root;
  for (const step of path) cursor = (cursor as Record<string | number, unknown>)[step];
  return cursor;
}

function setAt(root: unknown, path: JsonPath, value: unknown): void {
  if (path.length === 0) throw new Error('Cannot set the JSON root');
  let cursor: unknown = root;
  for (let index = 0; index < path.length - 1; index += 1) {
    cursor = (cursor as Record<string | number, unknown>)[path[index]!] as unknown;
  }
  (cursor as Record<string | number, unknown>)[path[path.length - 1]!] = value;
}

function deleteAt(root: unknown, container: JsonPath, key: string): void {
  const target = getAt(root, container);
  if (!isRecord(target)) throw new Error('Key location does not point to an object');
  delete target[key];
}

function flipChar(text: string, index: number, variant: number): string {
  const original = text[index]!;
  const originalIndex = FLIP_ALPHABET.indexOf(original);
  let replacement = FLIP_ALPHABET[((originalIndex < 0 ? 0 : originalIndex + 1) + variant) % FLIP_ALPHABET.length]!;
  if (replacement === original) replacement = original === 'x' ? 'y' : 'x';
  return `${text.slice(0, index)}${replacement}${text.slice(index + 1)}`;
}

interface OperatorParams {
  readonly charIndex: number;
  readonly keyIndex: number;
  readonly flipVariant: number;
  readonly numberIndex: number;
  readonly eventIndex: number;
}

function corruptText(operator: OperatorId, params: OperatorParams): string {
  switch (operator) {
    case 'truncate':
      return baseText.slice(0, params.charIndex % baseText.length);
    case 'delete-key': {
      const location = keyLocations[params.keyIndex % keyLocations.length]!;
      const copy = cloneJson();
      deleteAt(copy, location.container, location.key);
      return JSON.stringify(copy);
    }
    case 'flip-char':
      return flipChar(baseText, params.charIndex % baseText.length, params.flipVariant);
    case 'number-increment': {
      const path = numberPaths[params.numberIndex % numberPaths.length]!;
      const copy = cloneJson();
      const current = getAt(copy, path);
      if (typeof current !== 'number') throw new Error('Number path does not point to a number');
      setAt(copy, path, current + 1);
      return JSON.stringify(copy);
    }
    case 'unknown-event-type': {
      const copy = cloneJson();
      const history = copy.objectiveHistory as { events: JsonObject[] };
      const index = params.eventIndex % history.events.length;
      history.events[index] = { ...history.events[index]!, type: 'compat_unknown_event_type' };
      return JSON.stringify(copy);
    }
  }
}

function fixedCorruptions(): Record<OperatorId, string> {
  const checksumPrefix = '"checksum":"sha256:';
  const checksumCharIndex = baseText.indexOf(checksumPrefix) + checksumPrefix.length;
  if (baseText.indexOf(checksumPrefix) < 0) throw new Error('Base archive has no envelope checksum');
  const deleteKey = cloneJson();
  delete deleteKey.contentManifestHash;
  const numberIncrement = cloneJson();
  (numberIncrement.state as JsonObject).revision = ((numberIncrement.state as JsonObject).revision as number) + 1;
  const unknownEventType = cloneJson();
  const events = (unknownEventType.objectiveHistory as { events: JsonObject[] }).events;
  const eventIndex = events.findIndex((event) => event.type !== 'world_upgraded');
  if (eventIndex < 0) throw new Error('Base archive has no non-marker event');
  events[eventIndex] = { ...events[eventIndex]!, type: 'compat_unknown_event_type' };
  return {
    truncate: baseText.slice(0, Math.floor(baseText.length / 2)),
    'delete-key': JSON.stringify(deleteKey),
    'flip-char': flipChar(baseText, checksumCharIndex, 1),
    'number-increment': JSON.stringify(numberIncrement),
    'unknown-event-type': JSON.stringify(unknownEventType),
  };
}

function resealedText(mutate: (events: JsonObject[]) => void): string {
  const copy = cloneJson();
  const history = copy.objectiveHistory as JsonObject;
  const events = history.events as JsonObject[];
  mutate(events);
  const body: JsonObject = { ...history };
  delete body.checksum;
  history.checksum = m5PortableHistoryChecksum(
    body as unknown as Parameters<typeof m5PortableHistoryChecksum>[0],
  );
  return JSON.stringify(copy);
}

function expectInvalidState(text: string, label: string): void {
  let caught: unknown;
  try {
    parseM5PortableArchive(text, OPTIONS);
  } catch (error) {
    caught = error;
  }
  expect(caught, `${label}: expected ArchiveError`).toBeInstanceOf(ArchiveError);
  const archiveError = caught as ArchiveError;
  expect(archiveError.code, `${label}: expected IMPORT_INVALID_STATE, got ${archiveError.message}`)
    .toBe('IMPORT_INVALID_STATE');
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

beforeAll(() => {
  let state = createM5World({ seed: 'compat-corrupt-1', registry: REGISTRY });
  const tracker = new M5RunArchiveTracker(state);
  const outcome = advanceM5Month({
    state,
    archive: tracker.nextArchive(state),
    interruptionPolicy: 'none',
  });
  if (outcome.result.status !== 'applied') throw new Error(`M5 month did not apply: ${outcome.result.status}`);
  tracker.onAdvanceMonth(outcome.result.events);
  state = outcome.state;

  baseText = serializeM5PortableArchive(
    createM5PortableArchive(state, 1_700_000_000_000, tracker.events, OPTIONS),
  );
  baseJson = JSON.parse(baseText) as JsonObject;
  if (JSON.stringify(baseJson) !== baseText) throw new Error('Base archive JSON is not round-trip stable');
  baseHash = hashM5WorldState(state);
  baseCanonicalHash = hashCanonical(state);
  baseEventCount = (baseJson.objectiveHistory as { events: unknown[] }).events.length;
  collectKeyLocations(baseJson, [], keyLocations);
  collectNumberPaths(baseJson, [], numberPaths);
});

describe('M5 corruption import properties (C-07, C-08, C-09)', () => {
  it('[C-07] rejects or preserves the state hash across generated single-point archive corruptions', () => {
    const hits: Record<OperatorId, number> = {
      truncate: 0,
      'delete-key': 0,
      'flip-char': 0,
      'number-increment': 0,
      'unknown-event-type': 0,
    };
    fc.assert(
      fc.property(
        fc.constantFrom(...OPERATORS),
        fc.integer({ min: 0, max: baseText.length - 1 }),
        fc.integer({ min: 0, max: keyLocations.length - 1 }),
        fc.integer({ min: 0, max: 7 }),
        fc.integer({ min: 0, max: numberPaths.length - 1 }),
        fc.integer({ min: 0, max: baseEventCount - 1 }),
        (operator, charIndex, keyIndex, flipVariant, numberIndex, eventIndex) => {
          hits[operator] += 1;
          const mutated = corruptText(operator, {
            charIndex,
            keyIndex,
            flipVariant,
            numberIndex,
            eventIndex,
          });
          expect(mutated).not.toBe(baseText);
          try {
            const parsed = parseM5PortableArchive(mutated, OPTIONS);
            expect(hashM5WorldState(parsed.state)).toBe(baseHash);
            expect(hashCanonical(parsed.state)).toBe(baseCanonicalHash);
          } catch (error) {
            expect(error).toBeInstanceOf(ArchiveError);
          }
        },
      ),
      { seed: 20261217, numRuns: 60 },
    );

    for (const operator of OPERATORS) {
      expect(hits[operator], `operator ${operator} must be generated at least once`).toBeGreaterThan(0);
    }
  });

  it('[C-07] accepts a whitespace-only reformat of the base archive with the same state hash', () => {
    const reformatted = JSON.stringify(baseJson, null, 2);
    expect(reformatted).not.toBe(baseText);
    const parsed = parseM5PortableArchive(reformatted, OPTIONS);
    expect(hashM5WorldState(parsed.state)).toBe(baseHash);
    expect(hashCanonical(parsed.state)).toBe(baseCanonicalHash);
  });

  it('[C-07] rejects each fixed corruption example with ArchiveError', () => {
    const corruptions = fixedCorruptions();
    for (const operator of OPERATORS) {
      let caught: unknown;
      try {
        parseM5PortableArchive(corruptions[operator], OPTIONS);
      } catch (error) {
        caught = error;
      }
      expect(caught, `fixed ${operator} corruption must throw ArchiveError`).toBeInstanceOf(ArchiveError);
    }
  });

  it('[C-08] rejects resealed unknown event types, missing payload fields and descending sequences', () => {
    const eventIndex = (type: string): number => {
      const events = (baseJson.objectiveHistory as { events: JsonObject[] }).events;
      const index = events.findIndex((event) => event.type === type);
      if (index < 0) throw new Error(`Base archive has no ${type} event`);
      return index;
    };

    const dedicatedType = eventIndex('character_initialized');
    const bridgeType = eventIndex('month_advanced');
    expectInvalidState(
      resealedText((events) => {
        events[dedicatedType] = { ...events[dedicatedType]!, type: 'compat_unknown_event_type' };
      }),
      'unknown dedicated event type',
    );
    expectInvalidState(
      resealedText((events) => {
        events[bridgeType] = { ...events[bridgeType]!, type: 'compat_unknown_event_type' };
      }),
      'unknown bridged M4 event type',
    );

    expectInvalidState(
      resealedText((events) => {
        const event = events[dedicatedType]!;
        const payload = { ...(event.payload as JsonObject) };
        delete payload.characterId;
        events[dedicatedType] = { ...event, payload };
      }),
      'missing character_initialized.characterId',
    );
    expectInvalidState(
      resealedText((events) => {
        const event = events[dedicatedType]!;
        const payload = { ...(event.payload as JsonObject) };
        delete payload.templateId;
        events[dedicatedType] = { ...event, payload };
      }),
      'missing character_initialized.templateId',
    );

    expectInvalidState(
      resealedText((events) => {
        const first = events[0]!;
        events[0] = events[1]!;
        events[1] = first;
      }),
      'swapped adjacent history events 0/1',
    );
    expectInvalidState(
      resealedText((events) => {
        const earlier = events[1]!;
        events[1] = events[2]!;
        events[2] = earlier;
      }),
      'swapped adjacent history events 1/2',
    );
  });

  it('[C-09] leaves every stored record byte-identical when installPortableArchive rejects each corruption class', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-compat-corrupt-install';
    const existing = createM5World({ seed: 'compat-install-existing', registry: REGISTRY });
    const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 75 });
    await store.save(existing, existing.events, REGISTRY, { expectedPreviousRevision: null });
    const before = await readM5Raw(factory, dbName, existing.worldId);
    const beforeBytes = JSON.stringify(before);

    const corruptions = fixedCorruptions();
    for (const operator of OPERATORS) {
      await expect(store.installPortableArchive(corruptions[operator], REGISTRY))
        .rejects.toBeInstanceOf(ArchiveError);
      const after = await readM5Raw(factory, dbName, existing.worldId);
      expect(after, `raw records changed after ${operator}`).toEqual(before);
      expect(JSON.stringify(after), `raw record bytes changed after ${operator}`).toBe(beforeBytes);
      const loaded = await store.loadM5(existing.worldId, REGISTRY);
      expect(loaded.status).toBe('loaded');
      if (loaded.status === 'loaded') {
        expect(hashM5WorldState(loaded.state)).toBe(hashM5WorldState(existing));
      }
    }
    store.close();
  });
});
