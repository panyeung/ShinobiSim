import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { M5_PROVINCE_IDS } from '../../src/simulation/core/m5Types';
import { createM6WorldStateSchema, hashM6WorldState } from '../../src/simulation/core/m6State';
import type { M6ArchiveEvent, M6WorldState } from '../../src/simulation/core/m6Types';
import { compareStableIds } from '../../src/simulation/core/ids';
import { validateM9WorldState } from '../../src/simulation/core/m9Engine';
import type { M9ArchiveEvent, M9WorldState } from '../../src/simulation/core/m9Types';
import { RngStreams } from '../../src/simulation/core/rng';
import { openM6SaveStore, type M6SaveStore } from '../../src/persistence/m6Store';
import { M9_MAIN_BRANCH_ID, openM9SaveStore, type M9SaveStore } from '../../src/persistence/m9Store';
import { M6EngineService } from '../../src/workers/m6EngineService';
import { UiM6EngineService } from '../../src/workers/uiM6EngineService';
import { M9EngineService } from '../../src/workers/m9EngineService';
import { UiM9EngineService } from '../../src/workers/uiM9EngineService';
import {
  UI_READ_PROTOCOL,
  parseUiReadResponse,
  type UiReadResponse,
} from '../../src/workers/uiReadProtocol';
import { validateUiReadValue } from '../../src/workers/uiReadQueries';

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

// ---------------------------------------------------------------------------
// M11 W2 preflight wire (D61): validation round-trip, roll independence and
// the fixed full-holder caution (design §7 invariants 2/3/4).
// ---------------------------------------------------------------------------

const M6_SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);

function okPreflightValue(response: UiReadResponse): Record<string, unknown> {
  const parsed = parseUiReadResponse(response);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error.message);
  if (!parsed.value.ok) throw new Error(`ui.read.v1 failed: ${parsed.value.error.code} ${parsed.value.error.message}`);
  expect(parsed.value.kind).toBe('preflight');
  return parsed.value.value as Record<string, unknown>;
}

interface StagedM6Store {
  readonly store: M6SaveStore;
  readonly writes: string[];
}

/** Store boundary double: loads one staged revision and records every write. */
function stagedM6Store(staged: M6WorldState, events: readonly M6ArchiveEvent[]): StagedM6Store {
  const writes: string[] = [];
  const store: M6SaveStore = {
    save: async () => {
      writes.push('save');
      return { worldId: staged.worldId, revision: staged.revision, checksum: 'staged', savedAtEpochMs: NOW(), checkpointCreated: false };
    },
    loadM6: async () => ({
      status: 'loaded' as const,
      worldId: staged.worldId,
      revision: staged.revision,
      state: staged,
      header: {} as never,
      history: { events } as never,
      checksum: 'staged',
      savedAtEpochMs: NOW(),
    }),
    readArchivedEvents: async () => events,
    listWorlds: async () => [],
    exportPortableArchive: async () => { throw new Error('unused in preflight tests'); },
    installPortableArchive: async () => { throw new Error('unused in preflight tests'); },
    migrateStoredM5World: async () => { throw new Error('unused in preflight tests'); },
    migratePortableM5World: async () => { throw new Error('unused in preflight tests'); },
    close: () => undefined,
  };
  return { store, writes };
}

async function createM6EscapeWorld(seed: string): Promise<M6WorldState> {
  const store = openM6SaveStore({ indexedDB: new IDBFactory(), now: NOW, dbName: `m6-esc-${seed}` });
  const service = new M6EngineService({ store, registry: REGISTRY });
  try {
    const created = await service.create(seed) as M6WorldState;
    const actorId = created.politics.controlledCharacterId ?? created.characters[0]!.characterId;
    const advanced = await service.advance({
      commandId: `cmd-esc-advance-${seed}`,
      actorId,
      expectedRevision: created.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    } as never);
    if (advanced.status !== 'applied') throw new Error(`expected applied advance, got ${advanced.status}`);
    return await service.load(created.worldId);
  } finally {
    store.close();
  }
}

function stageM6Escape(base: M6WorldState, guardsZero: boolean): { readonly state: M6WorldState; readonly actorId: string } {
  const actorId = base.politics.controlledCharacterId ?? base.characters[0]!.characterId;
  const captor = [...base.characters]
    .filter((character) => character.status === 'living' && character.characterId !== actorId)
    .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
  const state = structuredClone(base);
  const health = state.healthByCharacterId[actorId]!;
  health.captivity = { captorCharacterId: captor.characterId, capturedMonthIndex: state.clock.monthIndex };
  health.lastEscapeAttemptMonthIndex = null;
  health.lastCaptivityExitMonthIndex = null;
  if (guardsZero) {
    const captorHealth = state.healthByCharacterId[captor.characterId]!;
    captorHealth.vitality = 0;
    captorHealth.energy = 0;
  }
  expect(M6_SCHEMA.safeParse(state).success).toBe(true);
  return { state, actorId };
}

function escapeCommand(actorId: string, expectedRevision: number, commandId: string): Record<string, unknown> {
  return { commandId, actorId, expectedRevision, kind: 'attempt_escape', payload: { captiveCharacterId: actorId } };
}

function countingM9Store(backing: M9SaveStore): { store: M9SaveStore; saves: string[] } {
  const saves: string[] = [];
  const store = new Proxy(backing, {
    get(target, property, receiver) {
      if (property === 'save') {
        return (...args: Parameters<M9SaveStore['save']>) => {
          saves.push('save');
          return target.save(...args);
        };
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { store, saves };
}

async function createM9Base(seed: string): Promise<M9WorldState> {
  const store = openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  const service = new M9EngineService({ store, now: NOW });
  const created = await service.create(seed) as M9WorldState;
  store.close();
  return created;
}

interface StagedM9Load {
  readonly service: M9EngineService;
  readonly uiService: UiM9EngineService;
  readonly staged: M9WorldState;
  readonly backing: M9SaveStore;
  readonly saves: string[];
}

async function loadM9Variant(
  base: { readonly state: M9WorldState; readonly events: readonly M9ArchiveEvent[] },
  mutate: (draft: M9WorldState) => void,
  rngSeed?: string,
): Promise<StagedM9Load> {
  const staged = structuredClone(base.state);
  mutate(staged);
  if (rngSeed !== undefined) {
    const names = Object.keys((base.state.rng as { readonly streams: Record<string, string> }).streams);
    staged.rng = RngStreams.fromSeed(rngSeed, names).snapshot() as never;
  }
  const issues = validateM9WorldState(staged);
  if (issues !== null) throw new Error(`staged M9 state is invalid: ${JSON.stringify(issues.slice(0, 3))}`);
  const backing = openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  await backing.save(staged, base.events, {
    worldId: staged.worldId,
    branchId: M9_MAIN_BRANCH_ID,
    expectedPreviousRevision: null,
  });
  const { store, saves } = countingM9Store(backing);
  const service = new M9EngineService({ store, now: NOW });
  await service.load(staged.worldId, M9_MAIN_BRANCH_ID);
  return { service, uiService: new UiM9EngineService({ service }), staged, backing, saves };
}

let preflightSeq = 0;
function m9PreflightRequest(state: M9WorldState, command: unknown): Record<string, unknown> {
  preflightSeq += 1;
  return {
    protocol: UI_READ_PROTOCOL,
    requestId: `m9-pf-${preflightSeq}`,
    scope: { engine: 'm9', worldId: state.worldId, branchId: M9_MAIN_BRANCH_ID },
    kind: 'preflight',
    payload: { command },
  };
}

function m9Command(
  state: M9WorldState,
  actorId: string,
  kind: string,
  payload: Record<string, unknown>,
  commandId: string,
): Record<string, unknown> {
  return { commandId, actorId, expectedRevision: state.revision, kind, payload };
}

describe('M11 W2 preflight wire (D61): fail-closed validation, roll independence and holder caution', () => {
  const bpArb = fc.integer({ min: 0, max: 10_000 });
  const outcomeIdArb = fc.constantFrom(
    'loot', 'lore', 'open', 'ward_strike', 'realm_trapped', 'realm_trial_passed', 'other_outcome',
  );
  const wireOddsArb: fc.Arbitrary<Record<string, unknown>> = fc.oneof(
    fc.constant({ kind: 'none' }),
    bpArb.map((chanceBP) => ({ kind: 'chance', chanceBP })),
    fc.array(fc.record({ outcome: outcomeIdArb, chanceBP: bpArb }), { minLength: 1, maxLength: 4 })
      .filter((outcomes) => new Set(outcomes.map((entry) => entry.outcome)).size === outcomes.length)
      .map((outcomes) => ({ kind: 'outcomes', outcomes })),
    fc.constant({ kind: 'multi-step' }),
  );
  const wireCautionArb = fc.oneof(fc.constant(null), fc.constant('ARTIFACT_HOLDER_CAP'));
  const wirePreflightArb = fc.record({
    revision: fc.integer({ min: 0, max: 1_000_000 }),
    status: fc.constantFrom('allowed' as const, 'rejected' as const),
    code: fc.oneof(fc.constant(null), fc.stringMatching(/^[A-Z_]{1,24}$/)),
    caution: wireCautionArb,
    odds: wireOddsArb,
  }).map((value) => value.status === 'rejected'
    ? { ...value, code: value.code ?? 'ARTIFACT_HOLDER_CAP', caution: null, odds: { kind: 'none' } }
    : { ...value, code: null });

  const withoutKey = (base: Record<string, unknown>, key: string): Record<string, unknown> =>
    Object.fromEntries(Object.entries(base).filter(([entryKey]) => entryKey !== key));

  const invalidMutations: ((base: Record<string, unknown>) => unknown)[] = [
    (base) => ({ ...base, caution: 'OTHER' }),
    (base) => withoutKey(base, 'caution'),
    (base) => ({ ...base, odds: undefined }),
    (base) => ({ ...base, odds: { kind: 'bogus' } }),
    (base) => ({ ...base, odds: { kind: 'chance', chanceBP: -1 } }),
    (base) => ({ ...base, odds: { kind: 'chance', chanceBP: 10_001 } }),
    (base) => ({ ...base, odds: { kind: 'chance', chanceBP: 1.5 } }),
    (base) => ({ ...base, odds: { kind: 'chance', chanceBP: '5000' } }),
    (base) => ({ ...base, odds: { kind: 'outcomes', outcomes: [] } }),
    (base) => ({
      ...base,
      odds: { kind: 'outcomes', outcomes: [{ outcome: 'loot', chanceBP: 1 }, { outcome: 'loot', chanceBP: 2 }] },
    }),
    (base) => ({ ...base, odds: { kind: 'outcomes', outcomes: [{ outcome: 'loot', chanceBP: 10_001 }] } }),
    (base) => ({ ...base, odds: { kind: 'outcomes', outcomes: [{ outcome: 'loot', chanceBP: 1.5 }] } }),
    (base) => ({ ...base, odds: { kind: 'outcomes', outcomes: [{ outcome: '', chanceBP: 1 }] } }),
    (base) => ({ ...base, revision: -1 }),
    (base) => ({ ...base, revision: 1.5 }),
    (base) => ({ ...base, status: 'maybe' }),
    (base) => ({ ...base, status: 'allowed', code: 'NOPE' }),
    (base) => ({ ...base, status: 'rejected', code: null }),
    (base) => ({ ...base, status: 'rejected', code: 'INVALID_COMMAND', caution: 'ARTIFACT_HOLDER_CAP' }),
    (base) => ({
      ...base,
      status: 'rejected',
      code: 'INVALID_COMMAND',
      caution: null,
      odds: { kind: 'chance', chanceBP: 5_000 },
    }),
  ];

  it('round-trips valid D61 wire values and fails closed for every malformed variant', () => {
    fc.assert(
      fc.property(
        wirePreflightArb,
        fc.integer({ min: 0, max: invalidMutations.length - 1 }),
        (value, mutationIndex) => {
          expect(validateUiReadValue('preflight', value)).toEqual({ ok: true });
          expect(validateUiReadValue('preflight', JSON.parse(JSON.stringify(value)))).toEqual({ ok: true });
          const mutated = invalidMutations[mutationIndex]!(value as Record<string, unknown>);
          expect(validateUiReadValue('preflight', mutated).ok).toBe(false);
        },
      ),
      { numRuns: 120, seed: 20261229 },
    );

    // Wire fields are required: the pre-D61 shape is no longer accepted.
    expect(validateUiReadValue('preflight', { revision: 0, status: 'allowed', code: null }).ok).toBe(false);
    expect(validateUiReadValue('preflight', {
      revision: 0, status: 'allowed', code: null, caution: null, odds: { kind: 'none' },
    })).toEqual({ ok: true });
    expect(validateUiReadValue('preflight', {
      revision: 0, status: 'rejected', code: 'INVALID_COMMAND', caution: null, odds: { kind: 'none' },
    })).toEqual({ ok: true });
  });

  it('M6 escape preflight is roll-independent: same state across RNG snapshots returns identical bytes', { timeout: 120_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9-]{1,18}$/),
        fc.array(fc.stringMatching(/^[a-z0-9-]{1,10}$/), { minLength: 3, maxLength: 3 }),
        async (worldSeed, rngSeeds) => {
          const created = await createM6EscapeWorld(worldSeed);
          const staged = stageM6Escape(created, false);
          const streamNames = Object.keys((created.rng as { streams: Record<string, string> }).streams);
          const values: string[] = [];
          for (const rngSeed of rngSeeds) {
            const variant = structuredClone(staged.state);
            variant.rng = RngStreams.fromSeed(rngSeed, streamNames).snapshot() as never;
            const { store, writes } = stagedM6Store(variant, variant.events);
            const service = new M6EngineService({ store, registry: REGISTRY });
            await service.load(variant.worldId);
            const uiService = new UiM6EngineService({ service });
            const command = escapeCommand(staged.actorId, variant.revision, `cmd-escape-${rngSeed}`);
            const value = okPreflightValue(await uiService.handleUiRead({
              protocol: UI_READ_PROTOCOL,
              requestId: `req-escape-${rngSeed}`,
              scope: { engine: 'm6', worldId: variant.worldId, branchId: 'main' },
              kind: 'preflight',
              payload: { command },
            }));
            expect(writes).toEqual([]);
            expect(Object.keys(value).sort()).toEqual(['caution', 'code', 'odds', 'revision', 'status']);
            expect(value.status).toBe('allowed');
            expect(value.code).toBeNull();
            expect(value.caution).toBeNull();
            const odds = value.odds as { kind: string; chanceBP?: number };
            expect(odds.kind).toBe('chance');
            const chanceBP = odds.chanceBP!;
            expect(Number.isInteger(chanceBP)).toBe(true);
            expect(chanceBP).toBeGreaterThanOrEqual(500);
            expect(chanceBP).toBeLessThanOrEqual(9000);
            expect('rollBP' in value).toBe(false);
            expect('outcome' in value).toBe(false);
            values.push(canonicalJson(value));

            const executed = await service.execute(command);
            expect(executed.status).toBe('applied');
            if (executed.status !== 'applied') throw new Error('expected applied attempt_escape');
            const event = executed.events[0] as {
              readonly type: string;
              readonly payload: { readonly chanceBP: number; readonly rollBP: number | null };
            };
            expect(event.payload.chanceBP).toBe(chanceBP);
            expect(event.payload.rollBP).not.toBeNull();
            const rollBP = event.payload.rollBP as number;
            expect(rollBP).toBe(RngStreams.fromSnapshot(variant.rng as never).nextInt('captivity.escape', 10_000));
            expect(event.type).toBe(rollBP < chanceBP ? 'captive_escape_succeeded' : 'captive_escape_failed');
          }
          expect(new Set(values).size).toBe(1);
        },
      ),
      { numRuns: 4, seed: 20261229 },
    );
  });

  it('guards === 0 escape preflight reports chanceBP 10000 and no roll is emitted', async () => {
    const created = await createM6EscapeWorld('m11-preflight-zero-guard');
    const staged = stageM6Escape(created, true);
    const { store } = stagedM6Store(staged.state, staged.state.events);
    const service = new M6EngineService({ store, registry: REGISTRY });
    await service.load(staged.state.worldId);
    const uiService = new UiM6EngineService({ service });
    const command = escapeCommand(staged.actorId, staged.state.revision, 'cmd-escape-zero');
    const value = okPreflightValue(await uiService.handleUiRead({
      protocol: UI_READ_PROTOCOL,
      requestId: 'req-zero-guard',
      scope: { engine: 'm6', worldId: staged.state.worldId, branchId: 'main' },
      kind: 'preflight',
      payload: { command },
    }));
    expect(value).toEqual({
      revision: staged.state.revision,
      status: 'allowed',
      code: null,
      caution: null,
      odds: { kind: 'chance', chanceBP: 10_000 },
    });
    const executed = await service.execute(command);
    expect(executed.status).toBe('applied');
    if (executed.status !== 'applied') throw new Error('expected applied attempt_escape');
    const event = executed.events[0] as {
      readonly type: string;
      readonly payload: { readonly chanceBP: number; readonly rollBP: number | null };
    };
    expect(event.type).toBe('captive_escape_succeeded');
    expect(event.payload.chanceBP).toBe(10_000);
    expect(event.payload.rollBP).toBeNull();
  });

  it('M9 explore_ruin preflight is roll-independent, writes nothing, and reports a state-derived holder caution', { timeout: 180_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9-]{1,18}$/),
        fc.array(fc.stringMatching(/^[a-z0-9-]{1,10}$/), { minLength: 3, maxLength: 3 }),
        async (worldSeed, rngSeeds) => {
          const base = await createM9Base(worldSeed);
          const actor = base.politics.controlledCharacterId!;
          const ruin = [...base.supernatural.ruins]
            .sort((left, right) => compareStableIds(left.ruinId, right.ruinId))
            .find((entry) => entry.remainingRelicBlueprintId !== null)!;
          const mutate = (draft: M9WorldState): void => {
            draft.characters.find((character) => character.characterId === actor)!.locationId = ruin.provinceId;
            for (const artifact of draft.supernatural.artifacts.slice(0, 3)) {
              artifact.holder = { kind: 'character', id: actor } as never;
            }
          };
          const values: string[] = [];
          for (const rngSeed of rngSeeds) {
            const loaded = await loadM9Variant({ state: base, events: base.events }, mutate, rngSeed);
            const before = await loaded.service.readPresentationSource();
            if (before.status !== 'ok') throw new Error('expected ok presentation source');
            const command = m9Command(loaded.staged, actor, 'explore_ruin', {
              actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious',
            }, `cmd-full-${rngSeed}`);
            const value = okPreflightValue(await loaded.uiService.handleUiRead(m9PreflightRequest(loaded.staged, command)));
            expect(value.status).toBe('allowed');
            expect(value.code).toBeNull();
            expect(value.caution).toBe('ARTIFACT_HOLDER_CAP');
            const odds = value.odds as { kind: string; outcomes: { outcome: string; chanceBP: number }[] };
            expect(odds.kind).toBe('outcomes');
            expect(odds.outcomes.map((entry) => entry.outcome)).toEqual(['loot', 'lore', 'open', 'ward_strike']);
            expect(odds.outcomes.reduce((sum, entry) => sum + entry.chanceBP, 0)).toBe(10_000);
            values.push(canonicalJson(value));
            expect(loaded.saves).toEqual([]);
            const after = await loaded.service.readPresentationSource();
            expect(canonicalJson(after)).toBe(canonicalJson(before));
            const executed = await loaded.service.execute(command);
            if (executed.status === 'rejected') expect(executed.code).toBe('ARTIFACT_HOLDER_CAP');
            else expect([('applied' as string), ('interrupted' as string), ('duplicate' as string)]).toContain(executed.status);
            loaded.backing.close();
          }
          expect(new Set(values).size).toBe(1);
        },
      ),
      { numRuns: 4, seed: 20261229 },
    );
  });

  it('full artifact holder: one fixed caution across rolls while the engine rejects ARTIFACT_HOLDER_CAP only on loot rolls', { timeout: 180_000 }, async () => {
    const base = await createM9Base('m11-preflight-full-holder');
    const actor = base.politics.controlledCharacterId!;
    const ruin = [...base.supernatural.ruins]
      .sort((left, right) => compareStableIds(left.ruinId, right.ruinId))
      .find((entry) => entry.remainingRelicBlueprintId !== null)!;
    const mutate = (draft: M9WorldState): void => {
      draft.characters.find((character) => character.characterId === actor)!.locationId = ruin.provinceId;
      for (const artifact of draft.supernatural.artifacts.slice(0, 3)) {
        artifact.holder = { kind: 'character', id: actor } as never;
      }
    };
    const values: string[] = [];
    const statuses: string[] = [];
    for (const rngSeed of ['holder-cap-1', 'holder-cap-2', 'holder-cap-3', 'holder-cap-4', 'holder-cap-5', 'holder-cap-6', 'holder-cap-7', 'holder-cap-8']) {
      const loaded = await loadM9Variant({ state: base, events: base.events }, mutate, rngSeed);
      const command = m9Command(loaded.staged, actor, 'explore_ruin', {
        actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious',
      }, `cmd-holder-${rngSeed}`);
      const value = okPreflightValue(await loaded.uiService.handleUiRead(m9PreflightRequest(loaded.staged, command)));
      expect(value).toEqual({
        revision: loaded.staged.revision,
        status: 'allowed',
        code: null,
        caution: 'ARTIFACT_HOLDER_CAP',
        odds: { kind: 'outcomes', outcomes: expect.any(Array) },
      });
      values.push(canonicalJson(value));
      const executed = await loaded.service.execute(command);
      statuses.push(executed.status === 'rejected' ? `rejected:${executed.code}` : executed.status);
      loaded.backing.close();
    }
    expect(new Set(values).size).toBe(1);
    expect(statuses).toContain('rejected:ARTIFACT_HOLDER_CAP');
    expect(statuses).toContain('applied');
  });

  it('M9 non-odds commands report none; deterministic rejections and transfer_artifact holder cap stay rejected', { timeout: 120_000 }, async () => {
    const base = await createM9Base('m11-preflight-other-kinds');
    const actor = base.politics.controlledCharacterId!;
    const loaded = await loadM9Variant({ state: base, events: base.events }, () => undefined);

    const select = okPreflightValue(await loaded.uiService.handleUiRead(m9PreflightRequest(loaded.staged, {
      kind: 'select_start_character', commandId: 'cmd-odds-select-1', actorId: 'player', characterId: actor,
    })));
    expect(select).toEqual({
      revision: loaded.staged.revision,
      status: 'allowed',
      code: null,
      caution: null,
      odds: { kind: 'none' },
    });

    const defaultRuin = [...base.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
    const notAtRuin = m9Command(loaded.staged, actor, 'explore_ruin', {
      actingCharacterId: actor, ruinId: defaultRuin.ruinId, approach: 'cautious',
    }, 'cmd-odds-not-at-ruin');
    const rejected = okPreflightValue(await loaded.uiService.handleUiRead(m9PreflightRequest(loaded.staged, notAtRuin)));
    expect(rejected).toEqual({
      revision: loaded.staged.revision,
      status: 'rejected',
      code: 'NOT_AT_RUIN_PROVINCE',
      caution: null,
      odds: { kind: 'none' },
    });
    loaded.backing.close();

    // transfer_artifact's ARTIFACT_HOLDER_CAP is deterministic (recipient full), not roll-dependent.
    const recipient = base.characters.find((character) => character.characterId !== actor && character.status === 'living')!;
    const transferLoaded = await loadM9Variant({ state: base, events: base.events }, (draft) => {
      draft.supernatural.artifacts[0]!.holder = { kind: 'character', id: actor } as never;
      for (const artifact of draft.supernatural.artifacts.slice(1, 4)) {
        artifact.holder = { kind: 'character', id: recipient.characterId } as never;
      }
    });
    const transfer = m9Command(transferLoaded.staged, actor, 'transfer_artifact', {
      actingCharacterId: actor,
      artifactId: transferLoaded.staged.supernatural.artifacts[0]!.artifactId,
      recipientCharacterId: recipient.characterId,
    }, 'cmd-odds-transfer-1');
    const transferValue = okPreflightValue(await transferLoaded.uiService.handleUiRead(m9PreflightRequest(transferLoaded.staged, transfer)));
    expect(transferValue).toEqual({
      revision: transferLoaded.staged.revision,
      status: 'rejected',
      code: 'ARTIFACT_HOLDER_CAP',
      caution: null,
      odds: { kind: 'none' },
    });
    const transferExecuted = await transferLoaded.service.execute(transfer);
    expect(transferExecuted.status).toBe('rejected');
    if (transferExecuted.status === 'rejected') expect(transferExecuted.code).toBe('ARTIFACT_HOLDER_CAP');
    transferLoaded.backing.close();
  });
});
