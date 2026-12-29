import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { openM6SaveStore, type M6SaveStore } from '../../src/persistence/m6Store';
import { M9_MAIN_BRANCH_ID, openM9SaveStore, type M9SaveStore } from '../../src/persistence/m9Store';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { createM6WorldStateSchema } from '../../src/simulation/core/m6State';
import type { M6ArchiveEvent, M6WorldState } from '../../src/simulation/core/m6Types';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { compareStableIds } from '../../src/simulation/core/ids';
import { m7Content } from '../../src/simulation/core/m7Content';
import {
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_CONFRONT_BASE_BP,
  M7_CONFRONT_MAX_BP,
  M7_CONFRONT_MIN_BP,
  M7_CREATURE_GOAL_MONTHS,
  M7_CREATURE_MAUL_BP,
  M7_CREATURE_MAUL_VITALITY,
  M7_CREATURE_MAX_GOALS,
  M7_CREATURE_MEMORY_CAP,
  M7_CREATURE_OBLIGATIONS_CAP,
  M7_ESCALATION_CAP_BP,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_MAX_PACTS_PER_CHARACTER,
  M7_NON_AWAKENED_CAP_BP,
  M7_PACT_GRANT_BP,
  M7_REALM_TRAP_BP,
  M7_REALM_TRIAL_BP,
  M7_TIER_BONUS_BP,
} from '../../src/simulation/core/m7Types';
import { validateM9WorldState } from '../../src/simulation/core/m9Engine';
import type { M9ArchiveEvent, M9WorldState } from '../../src/simulation/core/m9Types';
import { findContentRegistry } from '../../src/simulation/core/registry';
import { RngStreams } from '../../src/simulation/core/rng';
import { creatureConfrontSuccessBP } from '../../src/simulation/supernatural/creatures';
import { escalationTotalBP } from '../../src/simulation/supernatural/power';
import { M7_RUIN_FORMULA_BP } from '../../src/simulation/supernatural/ruins';
import { M7_RNG_STREAMS } from '../../src/simulation/supernatural/streams';
import { M6EngineService } from '../../src/workers/m6EngineService';
import { M9EngineService } from '../../src/workers/m9EngineService';
import { UiM6EngineService } from '../../src/workers/uiM6EngineService';
import { UiM9EngineService } from '../../src/workers/uiM9EngineService';
import { UI_READ_PROTOCOL, parseUiReadResponse, type UiReadResponse } from '../../src/workers/uiReadProtocol';

const NOW = () => 1_000;
const REGISTRY = createM6ContentRegistry();
const HIDDEN_LEAF = 'shinobi-m1:location-hidden-leaf';

// Same single-source rule constants the M9 engine composes into its rule configs.
const POWER_RULES = Object.freeze({
  tierBonusBP: M7_TIER_BONUS_BP,
  awakenedDecayStartMonths: M7_AWAKENED_DECAY_START_MONTHS,
  pactGrantBP: M7_PACT_GRANT_BP,
  escalationCapBP: M7_ESCALATION_CAP_BP,
  nonAwakenedCapBP: M7_NON_AWAKENED_CAP_BP,
  maxArtifactsPerCharacter: M7_MAX_ARTIFACTS_PER_CHARACTER,
  maxActivePactsPerCharacter: M7_MAX_PACTS_PER_CHARACTER,
});
const CREATURE_RULES = Object.freeze({
  maxGoals: M7_CREATURE_MAX_GOALS,
  maxMemory: M7_CREATURE_MEMORY_CAP,
  maxObligations: M7_CREATURE_OBLIGATIONS_CAP,
  maulBP: M7_CREATURE_MAUL_BP,
  maulVitality: M7_CREATURE_MAUL_VITALITY,
  goalMonths: M7_CREATURE_GOAL_MONTHS,
  confrontBaseBP: M7_CONFRONT_BASE_BP,
  confrontMinBP: M7_CONFRONT_MIN_BP,
  confrontMaxBP: M7_CONFRONT_MAX_BP,
});

function okPreflightValue(response: UiReadResponse): Record<string, unknown> {
  const parsed = parseUiReadResponse(response);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error.message);
  if (!parsed.value.ok) throw new Error(`ui.read.v1 failed: ${parsed.value.error.code} ${parsed.value.error.message}`);
  expect(parsed.value.kind).toBe('preflight');
  return parsed.value.value as Record<string, unknown>;
}

function accountingM9Store(backing: M9SaveStore): { store: M9SaveStore; saves: string[] } {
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
  base: M9WorldState,
  mutate: (draft: M9WorldState) => void,
  rngSeed?: string,
): Promise<StagedM9Load> {
  const staged = structuredClone(base);
  mutate(staged);
  if (rngSeed !== undefined) {
    const names = Object.keys((base.rng as { readonly streams: Record<string, string> }).streams);
    staged.rng = RngStreams.fromSeed(rngSeed, names).snapshot() as never;
  }
  const issues = validateM9WorldState(staged);
  if (issues !== null) throw new Error(`staged M9 state is invalid: ${JSON.stringify(issues.slice(0, 3))}`);
  const backing = openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  await backing.save(staged, base.events as readonly M9ArchiveEvent[], {
    worldId: staged.worldId,
    branchId: M9_MAIN_BRANCH_ID,
    expectedPreviousRevision: null,
  });
  const { store, saves } = accountingM9Store(backing);
  const service = new M9EngineService({ store, now: NOW });
  await service.load(staged.worldId, M9_MAIN_BRANCH_ID);
  return { service, uiService: new UiM9EngineService({ service }), staged, backing, saves };
}

let preflightSeq = 0;
function m9PreflightRequest(state: M9WorldState, command: unknown): Record<string, unknown> {
  preflightSeq += 1;
  return {
    protocol: UI_READ_PROTOCOL,
    requestId: `odds-m9-${preflightSeq}`,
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

interface StagedM6Store {
  readonly store: M6SaveStore;
  readonly writes: string[];
}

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
    exportPortableArchive: async () => { throw new Error('unused in odds tests'); },
    installPortableArchive: async () => { throw new Error('unused in odds tests'); },
    migrateStoredM5World: async () => { throw new Error('unused in odds tests'); },
    migratePortableM5World: async () => { throw new Error('unused in odds tests'); },
    close: () => undefined,
  };
  return { store, writes };
}

async function createM6EscapeWorld(seed: string): Promise<M6WorldState> {
  const store = openM6SaveStore({ indexedDB: new IDBFactory(), now: NOW, dbName: `m6-odds-esc-${seed}` });
  const service = new M6EngineService({ store, registry: REGISTRY });
  try {
    const created = await service.create(seed) as M6WorldState;
    const actorId = created.politics.controlledCharacterId ?? created.characters[0]!.characterId;
    const advanced = await service.advance({
      commandId: `cmd-odds-esc-advance-${seed}`,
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
  expect(createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(state).success).toBe(true);
  return { state, actorId };
}

function escapeCommand(actorId: string, expectedRevision: number, commandId: string): Record<string, unknown> {
  return { commandId, actorId, expectedRevision, kind: 'attempt_escape', payload: { captiveCharacterId: actorId } };
}

describe('M11 W2 same-source odds (D61 / design §5.5 / invariant 5)', () => {
  it('explore_ruin preview intervals match the engine threshold mapping and every actual roll', { timeout: 240_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9-]{1,16}$/),
        fc.constantFrom('cautious' as const, 'bold' as const),
        fc.integer({ min: 0, max: 3 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.array(fc.stringMatching(/^[a-z0-9-]{1,8}$/), { minLength: 2, maxLength: 2 }),
        async (worldSeed, approach, ruinPick, wardBroken, relicInstanced, holderFull, rngSeeds) => {
          const base = await createM9Base(worldSeed);
          const actor = base.politics.controlledCharacterId!;
          const sortedRuins = [...base.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId));
          const ruin = sortedRuins[ruinPick % sortedRuins.length]!;
          const mutate = (draft: M9WorldState): void => {
            draft.characters.find((character) => character.characterId === actor)!.locationId = ruin.provinceId;
            const nextRuin = draft.supernatural.ruins.find((entry) => entry.ruinId === ruin.ruinId)!;
            nextRuin.wardBroken = wardBroken;
            if (wardBroken) nextRuin.status = 'open';
            const gateRealm = draft.supernatural.realms.find((realm) => realm.gateRuinId === ruin.ruinId);
            if (gateRealm !== undefined && wardBroken) gateRealm.status = 'open';
            if (relicInstanced && nextRuin.remainingRelicBlueprintId !== null) {
              draft.supernatural.artifacts[0]!.blueprintId = nextRuin.remainingRelicBlueprintId;
            }
            if (holderFull) {
              for (const artifact of draft.supernatural.artifacts.slice(-3)) {
                artifact.holder = { kind: 'character', id: actor } as never;
              }
            }
          };
          for (const rngSeed of rngSeeds) {
            const loaded = await loadM9Variant(base, mutate, rngSeed);
            const command = m9Command(loaded.staged, actor, 'explore_ruin', {
              actingCharacterId: actor, ruinId: ruin.ruinId, approach,
            }, `cmd-odds-ruin-${rngSeed}`);
            const value = okPreflightValue(await loaded.uiService.handleUiRead(m9PreflightRequest(loaded.staged, command)));
            expect(value.status).toBe('allowed');
            expect(value.code).toBeNull();
            expect(value.caution).toBe(holderFull ? 'ARTIFACT_HOLDER_CAP' : null);
            const odds = value.odds as {
              readonly kind: string;
              readonly outcomes: readonly { readonly outcome: string; readonly chanceBP: number }[];
            };
            expect(odds.kind).toBe('outcomes');
            expect(odds.outcomes.map((entry) => entry.outcome)).toEqual(['loot', 'lore', 'open', 'ward_strike']);
            expect(odds.outcomes.reduce((sum, entry) => sum + entry.chanceBP, 0)).toBe(M7_RUIN_FORMULA_BP.rollScaleBP);
            for (const entry of odds.outcomes) {
              expect(Number.isInteger(entry.chanceBP)).toBe(true);
              expect(entry.chanceBP).toBeGreaterThanOrEqual(0);
              expect(entry.chanceBP).toBeLessThanOrEqual(M7_RUIN_FORMULA_BP.rollScaleBP);
            }
            const intervals = new Map<string, { readonly start: number; readonly end: number }>();
            let cursor = 0;
            for (const entry of odds.outcomes) {
              intervals.set(entry.outcome, { start: cursor, end: cursor + entry.chanceBP });
              cursor += entry.chanceBP;
            }
            const outcomeOfRoll = (rollBP: number): string | null => {
              for (const [outcome, interval] of intervals) {
                if (rollBP >= interval.start && rollBP < interval.end) return outcome;
              }
              return null;
            };
            const predictedRoll = RngStreams.fromSnapshot(loaded.staged.rng as never)
              .nextInt(M7_RNG_STREAMS.ruin, M7_RUIN_FORMULA_BP.rollScaleBP);
            const executed = await loaded.service.execute(command);
            if (executed.status === 'rejected') {
              expect(executed.code).toBe('ARTIFACT_HOLDER_CAP');
              expect(holderFull).toBe(true);
              const lootInterval = intervals.get('loot')!;
              expect(predictedRoll).toBeGreaterThanOrEqual(lootInterval.start);
              expect(predictedRoll).toBeLessThan(lootInterval.end);
            } else {
              expect(executed.status).toBe('applied');
              if (executed.status !== 'applied') throw new Error('expected applied explore_ruin');
              const event = executed.events[0] as {
                readonly type: string;
                readonly payload: { readonly rollBP: number; readonly outcome: string };
              };
              expect(event.type).toBe('ruin_explored');
              expect(event.payload.rollBP).toBe(predictedRoll);
              expect(outcomeOfRoll(event.payload.rollBP)).toBe(event.payload.outcome);
              if (holderFull) expect(event.payload.outcome).not.toBe('loot');
            }
            loaded.backing.close();
          }
        },
      ),
      { numRuns: 6, seed: 20261229 },
    );
  });

  it('enter_realm previews REALM_RULES trap/trial odds and the monthly realm draw follows them', { timeout: 240_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[a-z0-9-]{1,16}$/), async (worldSeed) => {
        const base = await createM9Base(worldSeed);
        const actor = base.politics.controlledCharacterId!;
        let eligible: {
          readonly realm: M9WorldState['supernatural']['realms'][number];
          readonly gate: M9WorldState['supernatural']['ruins'][number];
          readonly office: M9WorldState['politics']['offices'][number];
        } | null = null;
        for (const realm of base.supernatural.realms) {
          const gate = base.supernatural.ruins.find((entry) => entry.ruinId === realm.gateRuinId);
          if (gate === undefined) continue;
          const settlements = base.economy.settlements.filter((settlement) => settlement.provinceId === gate.provinceId);
          const settlement = [...settlements].sort(
            (left, right) => right.population - left.population || compareStableIds(left.settlementId, right.settlementId),
          )[0];
          if (settlement === undefined) continue;
          const office = base.politics.offices.find((entry) => entry.settlementId === settlement.settlementId);
          if (office === undefined || office.holderId === null || office.holderId === actor) continue;
          eligible = { realm, gate, office };
          break;
        }
        if (eligible === null) throw new Error('no enterable realm in generated world');
        const target = eligible;
        const mutate = (draft: M9WorldState): void => {
          const realm = draft.supernatural.realms.find((entry) => entry.realmId === target.realm.realmId)!;
          realm.status = 'open';
          const gate = draft.supernatural.ruins.find((entry) => entry.ruinId === target.gate.ruinId)!;
          gate.wardBroken = true;
          gate.status = 'open';
          draft.characters.find((character) => character.characterId === actor)!.locationId = gate.provinceId;
          draft.politics.delegations.push({
            delegationId: 'delegation-m11-odds-1',
            officeId: target.office.officeId,
            grantorId: target.office.holderId!,
            delegateId: actor,
            permissions: [`account.spend:${target.office.settlementId}`],
            expiresMonthIndex: null,
          } as never);
        };
        const loaded = await loadM9Variant(base, mutate);
        const enterCommand = m9Command(loaded.staged, actor, 'enter_realm', {
          actingCharacterId: actor, realmId: target.realm.realmId,
        }, 'cmd-odds-enter-realm');
        const value = okPreflightValue(await loaded.uiService.handleUiRead(m9PreflightRequest(loaded.staged, enterCommand)));
        expect(M7_REALM_TRIAL_BP + 1).toBeLessThanOrEqual(10_000);
        expect(value).toEqual({
          revision: loaded.staged.revision,
          status: 'allowed',
          code: null,
          caution: null,
          odds: {
            kind: 'outcomes',
            outcomes: [
              { outcome: 'realm_trapped', chanceBP: M7_REALM_TRAP_BP },
              { outcome: 'realm_trial_passed', chanceBP: M7_REALM_TRIAL_BP + 1 },
            ],
          },
        });
        loaded.saves.length = 0;

        const entered = await loaded.service.execute(enterCommand);
        expect(entered.status).toBe('applied');
        const source = await loaded.service.readPresentationSource();
        if (source.status !== 'ok') throw new Error('expected ok presentation source after enter_realm');
        const rng = RngStreams.fromSnapshot(source.state.rng as never);
        const trapRoll = rng.nextInt(M7_RNG_STREAMS.realm, 10_000);
        const trialRoll = rng.nextInt(M7_RNG_STREAMS.realm, 10_000);
        const advanced = await loaded.service.advance({
          commandId: 'cmd-odds-realm-advance',
          actorId: actor,
          expectedRevision: source.revision,
          kind: 'advance',
          payload: { months: 1, interruptionPolicy: 'none' },
        } as never);
        expect(advanced.status).toBe('applied');
        if (advanced.status !== 'applied') throw new Error('expected applied advance');
        const events = advanced.events as readonly { readonly type: string; readonly payload?: Record<string, unknown> }[];
        const visitorDied = events.some((event) =>
          event.type === 'character_died' && event.payload?.characterId === actor);
        const trapped = events.filter((event) =>
          event.type === 'realm_trapped' && event.payload?.visitorCharacterId === actor);
        const trials = events.filter((event) =>
          event.type === 'realm_trial_resolved' && event.payload?.visitorCharacterId === actor);
        if (visitorDied) {
          expect(trapped).toHaveLength(0);
          expect(trials).toHaveLength(0);
        } else if (trapRoll < M7_REALM_TRAP_BP) {
          expect(trapped).toHaveLength(1);
          expect(trials).toHaveLength(0);
        } else {
          expect(trapped).toHaveLength(0);
          expect(trials).toHaveLength(1);
          const trialOutcome = trials[0]!.payload?.outcome;
          expect(['passed', 'blessing'].includes(String(trialOutcome))).toBe(trialRoll <= M7_REALM_TRIAL_BP);
        }
        loaded.backing.close();
      }),
      { numRuns: 5, seed: 20261229 },
    );
  });

  it('confront_creature chanceBP equals the engine successBP and bounds the actual confrontation outcome', { timeout: 180_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9-]{1,16}$/),
        fc.integer({ min: 0, max: 3 }),
        fc.stringMatching(/^[a-z0-9-]{1,10}$/),
        async (worldSeed, creaturePick, rngSeed) => {
          const base = await createM9Base(worldSeed);
          const actor = base.politics.controlledCharacterId!;
          const sortedCreatures = [...base.supernatural.creatures].sort((left, right) => compareStableIds(left.creatureId, right.creatureId));
          const creature = sortedCreatures[creaturePick % sortedCreatures.length]!;
          const loaded = await loadM9Variant(base, (draft) => {
            draft.characters.find((character) => character.characterId === actor)!.locationId = creature.provinceId;
          }, rngSeed);
          const command = m9Command(loaded.staged, actor, 'confront_creature', {
            actingCharacterId: actor, creatureId: creature.creatureId, approach: 'drive_off',
          }, `cmd-odds-creature-${rngSeed}`);
          const value = okPreflightValue(await loaded.uiService.handleUiRead(m9PreflightRequest(loaded.staged, command)));
          expect(value.status).toBe('allowed');
          expect(value.code).toBeNull();
          expect(value.caution).toBeNull();
          const odds = value.odds as { readonly kind: string; readonly chanceBP?: number };
          expect(odds.kind).toBe('chance');
          const chanceBP = odds.chanceBP!;
          expect(Number.isInteger(chanceBP)).toBe(true);

          const registry = findContentRegistry(loaded.staged.content.hash)!;
          const content = m7Content(registry);
          const species = content.creatureSpeciesRecord(creature.speciesId);
          const actorBandBP = escalationTotalBP(loaded.staged, actor, {
            rules: POWER_RULES,
            artifactBlueprints: content.artifactBlueprints.map((blueprint) => ({
              blueprintId: blueprint.blueprintId,
              bandBP: blueprint.bandBP,
            })),
          });
          expect(chanceBP).toBe(creatureConfrontSuccessBP(actorBandBP, species.mightBP, CREATURE_RULES));

          const predictedRoll = RngStreams.fromSnapshot(loaded.staged.rng as never)
            .nextInt(M7_RNG_STREAMS.creature, 10_000);
          const executed = await loaded.service.execute(command);
          expect(executed.status).toBe('applied');
          if (executed.status !== 'applied') throw new Error('expected applied confront_creature');
          const event = executed.events[0] as { readonly type: string; readonly payload: { readonly outcome: string } };
          expect(event.type).toBe('creature_encounter_resolved');
          expect(['driven_off', 'mauled']).toContain(event.payload.outcome);
          expect(event.payload.outcome === 'driven_off').toBe(predictedRoll < chanceBP);
          loaded.backing.close();
        },
      ),
      { numRuns: 5, seed: 20261229 },
    );
  });

  it('attempt_escape odds equal the engine preflight event chanceBP and drop rollBP and the rolled outcome', { timeout: 180_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9-]{1,16}$/),
        fc.boolean(),
        fc.stringMatching(/^[a-z0-9-]{1,10}$/),
        async (worldSeed, guardsZero, rngSeed) => {
          const created = await createM6EscapeWorld(worldSeed);
          const staged = stageM6Escape(created, guardsZero);
          const names = Object.keys((created.rng as { readonly streams: Record<string, string> }).streams);
          const variant = structuredClone(staged.state);
          variant.rng = RngStreams.fromSeed(rngSeed, names).snapshot() as never;
          const { store, writes } = stagedM6Store(variant, variant.events);
          const service = new M6EngineService({ store, registry: REGISTRY });
          await service.load(variant.worldId);
          const uiService = new UiM6EngineService({ service });
          const command = escapeCommand(staged.actorId, variant.revision, `cmd-odds-escape-${rngSeed}`);
          const value = okPreflightValue(await uiService.handleUiRead({
            protocol: UI_READ_PROTOCOL,
            requestId: `req-odds-escape-${rngSeed}`,
            scope: { engine: 'm6', worldId: variant.worldId, branchId: 'main' },
            kind: 'preflight',
            payload: { command },
          }));
          expect(writes).toEqual([]);
          expect(Object.keys(value).sort()).toEqual(['caution', 'code', 'odds', 'revision', 'status']);
          expect(value.status).toBe('allowed');
          expect(value.code).toBeNull();
          expect(value.caution).toBeNull();
          const odds = value.odds as { readonly kind: string; readonly chanceBP?: number };
          expect(odds.kind).toBe('chance');
          const chanceBP = odds.chanceBP!;
          if (guardsZero) {
            expect(chanceBP).toBe(10_000);
          } else {
            expect(Number.isInteger(chanceBP)).toBe(true);
            expect(chanceBP).toBeGreaterThanOrEqual(500);
            expect(chanceBP).toBeLessThanOrEqual(9000);
          }
          const executed = await service.execute(command);
          expect(executed.status).toBe('applied');
          if (executed.status !== 'applied') throw new Error('expected applied attempt_escape');
          const event = executed.events[0] as {
            readonly type: string;
            readonly payload: { readonly chanceBP: number; readonly rollBP: number | null };
          };
          expect(event.payload.chanceBP).toBe(chanceBP);
          if (guardsZero) {
            expect(event.type).toBe('captive_escape_succeeded');
            expect(event.payload.rollBP).toBeNull();
          } else {
            const rollBP = event.payload.rollBP as number;
            expect(rollBP).toBe(RngStreams.fromSnapshot(variant.rng as never).nextInt('captivity.escape', 10_000));
            expect(event.type).toBe(rollBP < chanceBP ? 'captive_escape_succeeded' : 'captive_escape_failed');
          }
        },
      ),
      { numRuns: 4, seed: 20261229 },
    );
  });

  it('start_combat reports multi-step odds without a win rate and other commands report none', { timeout: 120_000 }, async () => {
    const store = openM6SaveStore({ indexedDB: new IDBFactory(), now: NOW, dbName: 'm6-odds-combat' });
    const service = new M6EngineService({ store, registry: REGISTRY });
    const created = await service.create('m11-odds-combat') as M6WorldState;
    const actor = created.politics.controlledCharacterId!;
    const advanced = await service.advance({
      commandId: 'cmd-odds-adv-1', actorId: actor, expectedRevision: 0, kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    } as never);
    expect(advanced.status).toBe('applied');
    const loaded = await service.load(created.worldId);
    const opponent = loaded.characters
      .filter((character) => character.status === 'living' && character.characterId !== actor)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
    const staged = structuredClone(loaded);
    for (const character of staged.characters) {
      if (character.characterId === actor || character.characterId === opponent.characterId) {
        character.locationId = HIDDEN_LEAF;
        character.activeActivityId = null;
      }
    }
    staged.activities = staged.activities.filter(
      (activity) => activity.actorId !== actor && activity.actorId !== opponent.characterId,
    );
    for (const id of [actor, opponent.characterId]) {
      const health = staged.healthByCharacterId[id]!;
      health.vitality = 1000;
      health.energy = 1000;
      health.injuries = [];
      health.captivity = null;
      health.lastEscapeAttemptMonthIndex = null;
      health.lastCaptivityExitMonthIndex = null;
    }
    const { store: stagedStore } = stagedM6Store(staged, staged.events);
    const stagedService = new M6EngineService({ store: stagedStore, registry: REGISTRY });
    await stagedService.load(staged.worldId);
    const uiService = new UiM6EngineService({ service: stagedService });
    const scope = { engine: 'm6' as const, worldId: staged.worldId, branchId: 'main' };

    const combat = okPreflightValue(await uiService.handleUiRead({
      protocol: UI_READ_PROTOCOL,
      requestId: 'req-odds-combat',
      scope,
      kind: 'preflight',
      payload: {
        command: {
          commandId: 'cmd-odds-combat-1', actorId: actor, expectedRevision: staged.revision, kind: 'start_combat',
          payload: {
            arenaId: 'shinobi-m4:arena-p1', mode: 'hostile', objective: { kind: 'defeat' },
            allyIds: [actor], opponentIds: [opponent.characterId],
            ordersByCharacterId: {
              [actor]: [
                { condition: { kind: 'always' }, actionId: 'strike', techniqueId: 'shinobi-m5:technique-01' },
                { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
              ],
            },
            interruptionPolicy: 'none',
          },
        },
      },
    }));
    expect(combat).toEqual({
      revision: staged.revision,
      status: 'allowed',
      code: null,
      caution: null,
      odds: { kind: 'multi-step' },
    });

    const focus = okPreflightValue(await uiService.handleUiRead({
      protocol: UI_READ_PROTOCOL,
      requestId: 'req-odds-focus',
      scope,
      kind: 'preflight',
      payload: {
        command: {
          commandId: 'cmd-odds-focus-1', actorId: actor, expectedRevision: staged.revision,
          kind: 'set_focus', payload: { characterId: opponent.characterId },
        },
      },
    }));
    expect(focus).toEqual({
      revision: staged.revision,
      status: 'allowed',
      code: null,
      caution: null,
      odds: { kind: 'none' },
    });
    store.close();
  });
});
