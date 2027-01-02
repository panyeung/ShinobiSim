import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import {
  localizeM6BlueprintName,
  localizeM6KnowledgeName,
  localizeM6ProvinceId,
  localizeM6RoleSlot,
  localizeM6SettlementId,
  localizeM6Text,
} from '../../src/app/m6Localization';
import { m6AdjacentProvinces } from '../../src/app/m6App';
import { m5ArenaIdForProvince } from '../../src/app/m5App';
import { openM6SaveStore, type M6SaveStore } from '../../src/persistence/m6Store';
import { createM6ContentRegistry, m6Content } from '../../src/simulation/core/m6Content';
import { M4_CONTENT_PACK } from '../../src/simulation/core/m4Content';
import { M5_PROVINCE_IDS } from '../../src/simulation/core/m5Types';
import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../../src/simulation/core/m6Queries';
import {
  M6_FOUNDING_COST_CURRENCY,
  M6_FOUNDING_COST_FOOD,
  M6_FOUNDING_MIGRANTS,
  type M6WorldState,
} from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import {
  rankPoliticsSuccessionHeirs,
  type PoliticsSuccessionTier,
} from '../../src/simulation/politics/succession';
import type { M6NonAdvanceCommand } from '../../src/workers/m6Protocol';
import { M6EngineService } from '../../src/workers/m6EngineService';
import type { SessionScope } from '../../src/ui/model';
import type { CombatDomainDto, FamilyDomainDto, NationsDomainDto } from '../../src/ui/domains';
import type { UiIntent } from '../../src/ui/intents';
import { buildM6IntentCommand } from '../../src/ui/adapters/m6';
import { buildM6Domain, type M6DomainSource } from '../../src/ui/adapters/m6Domains';

/* ------------------------------------------------------------------------- */
/* Real M6 service fixtures                                                  */
/* ------------------------------------------------------------------------- */

const NOW = () => 5_000;
const REGISTRY = createM6ContentRegistry();
const PACK = m6Content(REGISTRY);
const SEED = 'm11-a1-m6-adapter';
const PROFESSION = 'shinobi-m5:profession-1';
const VILLAGE_OFFICE_ID = 'shinobi-m6:office-authority-v1';
const VILLAGE_SETTLEMENT_ID = 'shinobi-m6:settlement-v1';
const CLOSERS: Array<() => void> = [];

afterEach(() => {
  for (const close of CLOSERS.splice(0).reverse()) close();
});

function openService(): {
  readonly service: M6EngineService;
  readonly store: M6SaveStore;
} {
  const store = openM6SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  const service = new M6EngineService({ store, registry: REGISTRY, now: NOW });
  CLOSERS.push(() => service.close());
  CLOSERS.push(() => store.close());
  return { service, store };
}

/**
 * Wraps a real store so `M6EngineService.load` injects a staged state while
 * archived history stays the real one. Only `loadM6` changes; preflight then
 * runs the real engine on the staged clone. Staged states in tests are marked
 * "staged" in the test name and only mutate fields the strict schema accepts.
 */
function serviceWithStagedState(store: M6SaveStore, staged: M6WorldState): M6EngineService {
  const wrapped: M6SaveStore = {
    save: (...args) => store.save(...args),
    loadM6: async (worldId, registry) => {
      const loaded = await store.loadM6(worldId, registry);
      if (loaded.status !== 'loaded' && loaded.status !== 'recovered') return loaded;
      return { ...loaded, state: staged, revision: staged.revision };
    },
    readArchivedEvents: (worldId, registry) => store.readArchivedEvents(worldId, registry),
    listWorlds: (registry) => store.listWorlds(registry),
    exportPortableArchive: (worldId, registry, exportedAtEpochMs) =>
      store.exportPortableArchive(worldId, registry, exportedAtEpochMs),
    installPortableArchive: (text, registry) => store.installPortableArchive(text, registry),
    migrateStoredM5World: (sourceWorldId, registry) => store.migrateStoredM5World(sourceWorldId, registry),
    migratePortableM5World: (text, registry) => store.migratePortableM5World(text, registry),
    close: () => {},
  };
  const service = new M6EngineService({ store: wrapped, registry: REGISTRY, now: NOW });
  CLOSERS.push(() => service.close());
  return service;
}

function sourceOfState(state: M6WorldState, revision = state.revision): M6DomainSource {
  return {
    scope: null,
    revision,
    state,
    queries: {
      nations: listNations(state),
      settlementsCivics: listSettlementsCivics(state),
      institutions: listInstitutions(state),
      knowledge: listKnowledge(state),
      research: listResearch(state),
      wars: listWars(state),
    },
  };
}

async function sourceOfService(service: M6EngineService): Promise<M6DomainSource> {
  const source = await service.readPresentationSource();
  if (source.status !== 'ok') throw new Error(`expected a loaded world, got ${source.status}`);
  return sourceOfState(source.state, source.revision);
}

function combatOf(source: M6DomainSource): CombatDomainDto {
  return buildM6Domain(source, { kind: 'combat' });
}

function scopeOf(state: M6WorldState): SessionScope {
  return { engine: 'm6', worldId: state.worldId, branchId: 'main' };
}

function commandOf(
  state: M6WorldState,
  revision: number,
  intent: UiIntent,
): M6NonAdvanceCommand {
  const actorId = state.politics.controlledCharacterId;
  if (actorId === null) throw new Error('missing controlled character');
  const built = buildM6IntentCommand(intent, scopeOf(state), actorId, revision);
  if (!built.ok) throw new Error(`intent build failed: ${built.code} ${built.message}`);
  return built.command;
}

function controlledOf(state: M6WorldState) {
  const actorId = state.politics.controlledCharacterId;
  if (actorId === null) throw new Error('missing controlled character');
  const actor = state.characters.find((character) => character.characterId === actorId);
  if (actor === undefined) throw new Error('controlled character not found');
  return actor;
}

function peersAtActorLocation(state: M6WorldState): M6WorldState['characters'][number][] {
  const actor = controlledOf(state);
  return state.characters.filter((character) =>
    character.status === 'living'
    && character.characterId !== actor.characterId
    && character.locationId === actor.locationId);
}

function arenaProvince(arenaId: string): string | null {
  for (const entry of M4_CONTENT_PACK.definitions) {
    if (entry.kind !== 'm4_arena') continue;
    const data = entry.data as { readonly arenaId: string; readonly provinceId: string };
    if (data.arenaId === arenaId) return data.provinceId;
  }
  return null;
}

function actionOf(dto: { readonly actions: readonly { kind: string; enabled: boolean; reason: string | null }[] }, kind: string) {
  const found = dto.actions.find((entry) => entry.kind === kind);
  if (found === undefined) throw new Error(`missing action ${kind}`);
  return found;
}

function familyOf(source: M6DomainSource): FamilyDomainDto {
  return buildM6Domain(source, { kind: 'family' });
}

function nationsOf(source: M6DomainSource): NationsDomainDto {
  return buildM6Domain(source, { kind: 'nations' });
}

function numbersOf(text: string): number[] {
  return [...text.matchAll(/\d+/g)].map((match) => Number(match[0]));
}

function expectChineseText(value: string, label: string): void {
  expect(value.length, `${label} length`).toBeGreaterThan(0);
  expect(value, `${label} has Chinese`).toMatch(/[\u3400-\u9fff]/);
  expect(value, `${label} has no ASCII letters`).not.toMatch(/[A-Za-z]/);
  expect(value, `${label} no raw ids`).not.toContain('shinobi-');
  expect(value, `${label} no permission ids`).not.toMatch(/(?:account|contract|combat)\./);
}

async function preflightAllowed(
  service: M6EngineService,
  state: M6WorldState,
  revision: number,
  intent: UiIntent,
): Promise<boolean> {
  const command = commandOf(state, revision, intent);
  const result = await service.preflight(command);
  return result.status === 'allowed';
}

const SUCCESSION_TIER_CHINESE: Readonly<Record<PoliticsSuccessionTier, string>> = {
  descendant: '直属后代',
  blood: '血亲',
  social: '社会子女',
  disciple: '弟子',
};

/* ------------------------------------------------------------------------- */
/* Combat DTO: arena mapping, fightable roster and disable reason precedence */
/* ------------------------------------------------------------------------- */

const PEER_KINDS = ['free', 'busy', 'captive', 'vit0', 'deceased', 'elsewhere'] as const;
type PeerKind = (typeof PEER_KINDS)[number];

function stagePeer(
  state: M6WorldState,
  peerId: string,
  kind: PeerKind,
): void {
  const peer = state.characters.find((character) => character.characterId === peerId);
  if (peer === undefined) throw new Error(`missing peer ${peerId}`);
  const health = state.healthByCharacterId[peerId];
  if (health === undefined) throw new Error(`missing health ${peerId}`);
  peer.status = 'living';
  peer.activeActivityId = null;
  peer.locationId = controlledOf(state).locationId;
  health.captivity = null;
  health.vitality = 5;
  if (kind === 'busy') peer.activeActivityId = 'activity_staged_0001';
  if (kind === 'captive') {
    health.captivity = { captorCharacterId: controlledOf(state).characterId, capturedMonthIndex: 0 };
  }
  if (kind === 'vit0') health.vitality = 0;
  if (kind === 'deceased') peer.status = 'deceased';
  if (kind === 'elsewhere') peer.locationId = 'shinobi-m3:province-p8';
}

function stagedCombatWorld(peerKinds: readonly PeerKind[]): M6WorldState {
  const state = structuredClone(createM6World({ seed: SEED, registry: REGISTRY, professionId: PROFESSION }));
  state.clock.monthIndex = 2;
  const actor = controlledOf(state);
  actor.activeActivityId = null;
  const actorHealth = state.healthByCharacterId[actor.characterId]!;
  actorHealth.captivity = null;
  actorHealth.vitality = 10;
  const peers = peersAtActorLocation(state);
  if (peers.length < peerKinds.length) throw new Error('not enough peers to stage');
  for (const [index, kind] of peerKinds.entries()) {
    stagePeer(state, peers[index]!.characterId, kind);
  }
  return state;
}

describe('M6 combat DTO: executable arena id and fightable roster', () => {
  it('maps each of the 8 provinces to its M4 arena and rejects unknown locations', async () => {
    const { service } = openService();
    const world = await service.create(SEED, PROFESSION);
    expect(M5_PROVINCE_IDS).toHaveLength(8);
    for (const provinceId of M5_PROVINCE_IDS) {
      const staged = structuredClone(world);
      const actor = controlledOf(staged);
      actor.locationId = provinceId;
      const dto = combatOf(sourceOfState(staged));
      expect(dto.arenaId).toBe(m5ArenaIdForProvince(provinceId));
      expect(dto.arenaId).not.toBeNull();
      expect(arenaProvince(dto.arenaId!)).toBe(provinceId);
      expect(dto.arenaId).toMatch(/^shinobi-m4:arena-p[1-8]$/);
    }

    const staged = structuredClone(world);
    const actor = controlledOf(staged);
    staged.clock.monthIndex = 1;
    actor.activeActivityId = null;
    actor.locationId = 'shinobi-unknown:void';
    const actorHealth = staged.healthByCharacterId[actor.characterId]!;
    actorHealth.captivity = null;
    actorHealth.vitality = 10;
    const dto = combatOf(sourceOfState(staged));
    expect(dto.arenaId).toBeNull();
    const start = actionOf(dto, 'start_combat');
    expect(start.enabled).toBe(false);
    expect(start.reason).toContain('当地无可用竞技场');
  });

  it('keeps strikeTechniqueId fixed to the basic strike for M6', async () => {
    const { service } = openService();
    const world = await service.create(SEED, PROFESSION);
    const dto = combatOf(sourceOfState(world));
    expect(dto.strikeTechniqueId).toBe('shinobi-m4:technique-basic-strike');
  });

  it('explicit samples: every non-fightable class is excluded from opponents but busy stays in targets', () => {
    const world = structuredClone(createM6World({ seed: SEED, registry: REGISTRY, professionId: PROFESSION }));
    const actorId = controlledOf(world).characterId;
    const peerCount = peersAtActorLocation(world).length;
    const all = (kind: PeerKind | 'mixed'): PeerKind[] => {
      if (kind === 'mixed') {
        return Array.from({ length: peerCount }, (_, index) => PEER_KINDS[index % PEER_KINDS.length]!);
      }
      return Array.from({ length: peerCount }, () => kind);
    };

    const busy = combatOf(sourceOfState(stagedCombatWorld(all('busy'))));
    expect(busy.opponents).toEqual([]);
    expect(busy.allies).toEqual([]);
    expect(busy.targets?.map((entry) => entry.id)).toEqual(peersAtActorLocation(world).map((peer) => peer.characterId).sort());
    const busyStart = actionOf(busy, 'start_combat');
    expect(busyStart.enabled).toBe(false);
    expect(busyStart.reason).toContain('推进月份后再看');
    expect(actionOf(busy, 'avoid_conflict').enabled).toBe(true);

    for (const kind of ['captive', 'vit0'] as const) {
      const dto = combatOf(sourceOfState(stagedCombatWorld(all(kind))));
      expect(dto.opponents, kind).toEqual([]);
      expect(dto.targets?.map((entry) => entry.id)).toEqual(peersAtActorLocation(world).map((peer) => peer.characterId).sort());
      expect(actionOf(dto, 'start_combat').enabled, kind).toBe(false);
      expect(actionOf(dto, 'avoid_conflict').enabled, kind).toBe(true);
    }

    for (const kind of ['deceased', 'elsewhere'] as const) {
      const dto = combatOf(sourceOfState(stagedCombatWorld(all(kind))));
      expect(dto.opponents, kind).toEqual([]);
      expect(dto.targets, kind).toEqual([]);
      const start = actionOf(dto, 'start_combat');
      expect(start.enabled, kind).toBe(false);
      expect(start.reason, kind).toContain('附近没有可交锋的对手');
      expect(actionOf(dto, 'avoid_conflict').enabled, kind).toBe(false);
    }

    const mixedState = stagedCombatWorld(all('mixed'));
    const mixed = combatOf(sourceOfState(mixedState));
    const expectedFightable = peersAtActorLocation(mixedState).filter((peer) => {
      const health = mixedState.healthByCharacterId[peer.characterId];
      return peer.status === 'living'
        && peer.activeActivityId === null
        && (health?.captivity ?? null) === null
        && (health?.vitality ?? 0) >= 1;
    }).map((peer) => peer.characterId).sort();
    expect(mixed.opponents.map((entry) => entry.characterId)).toEqual(expectedFightable);
    expect(mixed.allies.map((entry) => entry.characterId)).toEqual(expectedFightable);
    expect(actionOf(mixed, 'start_combat').enabled).toBe(true);
    expect(actionOf(mixed, 'start_combat').reason).toBeNull();

    const mixedPeers = peersAtActorLocation(mixedState);
    const busyIds = new Set(mixedState.characters
      .filter((character) => character.activeActivityId !== null && character.characterId !== actorId)
      .map((character) => character.characterId));
    expect(busyIds.size).toBeGreaterThan(0);
    expect(mixedPeers.length).toBeGreaterThan(0);
    for (const id of busyIds) {
      expect(mixed.targets?.some((entry) => entry.id === id)).toBe(true);
      expect(mixed.opponents.some((entry) => entry.characterId === id)).toBe(false);
    }
  });

  it('property: opponents equal the fightable peer set and targets keep every living peer (fast-check)', () => {
    const base = structuredClone(createM6World({ seed: SEED, registry: REGISTRY, professionId: PROFESSION }));
    const peerCount = peersAtActorLocation(base).length;
    expect(peerCount).toBeGreaterThanOrEqual(6);

    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...PEER_KINDS), { minLength: peerCount, maxLength: peerCount }),
        (kinds) => {
          const state = stagedCombatWorld(kinds as readonly PeerKind[]);
          const dto = combatOf(sourceOfState(state));
          const peers = peersAtActorLocation(state);
          const expectedFightable = peers.filter((peer) => {
            const health = state.healthByCharacterId[peer.characterId];
            return peer.activeActivityId === null
              && (health?.captivity ?? null) === null
              && (health?.vitality ?? 0) >= 1;
          }).map((peer) => peer.characterId).sort();
          const expectedTargets = peers.filter((peer) => peer.status === 'living').map((peer) => peer.characterId).sort();
          const busyIds = peers
            .filter((peer) => peer.activeActivityId !== null)
            .map((peer) => peer.characterId);
          expect(dto.opponents.map((entry) => entry.characterId)).toEqual(expectedFightable);
          expect(dto.allies.map((entry) => entry.characterId)).toEqual(expectedFightable);
          expect((dto.targets ?? []).map((entry) => entry.id)).toEqual(expectedTargets);
          for (const busyId of busyIds) {
            expect(dto.targets?.some((entry) => entry.id === busyId), `busy ${busyId} in targets`).toBe(true);
            expect(dto.opponents.some((entry) => entry.characterId === busyId), `busy ${busyId} not opponent`).toBe(false);
          }
          const fightableIds = peers.filter((peer) => {
            const health = state.healthByCharacterId[peer.characterId];
            return peer.activeActivityId === null
              && (health?.captivity ?? null) === null
              && (health?.vitality ?? 0) >= 1;
          }).map((peer) => peer.characterId);
          expect(actionOf(dto, 'start_combat').enabled).toBe(fightableIds.length > 0);
          expect(actionOf(dto, 'avoid_conflict').enabled).toBe(peers.length > 0);
        },
      ),
      { seed: 20261229, numRuns: 80 },
    );
  });

  it('takes the first disabled reason in the documented precedence order', () => {
    const base = structuredClone(createM6World({ seed: SEED, registry: REGISTRY, professionId: PROFESSION }));
    const actorId = controlledOf(base).characterId;
    const peerIds = peersAtActorLocation(base).map((peer) => peer.characterId);

    // 1. month 0 wins over a missing controlled character.
    const monthZero = structuredClone(base);
    monthZero.politics.controlledCharacterId = null;
    expect(actionOf(combatOf(sourceOfState(monthZero)), 'start_combat').reason).toBe('第 0 月还不能交锋，请先推进月份。');

    // 2. no controlled character.
    const noActor = structuredClone(base);
    noActor.clock.monthIndex = 1;
    noActor.politics.controlledCharacterId = null;
    expect(actionOf(combatOf(sourceOfState(noActor)), 'start_combat').reason).toBe(localizeM6Text('m6.reason.noActor'));

    // 3. captive wins over zero vitality, activity and missing arena.
    const captive = stagedCombatWorld(peerIds.map(() => 'free'));
    captive.clock.monthIndex = 1;
    const captiveActor = controlledOf(captive);
    const captorId = captive.characters.find((character) => character.characterId === peerIds[0])!.characterId;
    captive.healthByCharacterId[actorId]!.captivity = { captorCharacterId: captorId, capturedMonthIndex: 0 };
    captive.healthByCharacterId[actorId]!.vitality = 0;
    captiveActor.activeActivityId = 'activity_staged_0001';
    captiveActor.locationId = 'shinobi-unknown:void';
    const captiveReason = actionOf(combatOf(sourceOfState(captive)), 'start_combat').reason;
    expect(captiveReason).not.toBeNull();
    expect(captiveReason).not.toContain('体力');
    expect(captiveReason).not.toContain('活动');
    expect(captiveReason).not.toContain('竞技场');

    // 4. zero vitality wins over activity and missing arena.
    const exhausted = stagedCombatWorld(peerIds.map(() => 'free'));
    exhausted.clock.monthIndex = 1;
    const exhaustedActor = controlledOf(exhausted);
    exhausted.healthByCharacterId[actorId]!.vitality = 0;
    exhaustedActor.activeActivityId = 'activity_staged_0001';
    exhaustedActor.locationId = 'shinobi-unknown:void';
    const exhaustedReason = actionOf(combatOf(sourceOfState(exhausted)), 'start_combat').reason;
    expect(exhaustedReason).toContain('体力');
    expect(exhaustedReason).not.toContain('活动');
    expect(exhaustedReason).not.toContain('竞技场');

    // 5. active activity wins over missing arena.
    const busy = stagedCombatWorld(peerIds.map(() => 'free'));
    busy.clock.monthIndex = 1;
    const busyActor = controlledOf(busy);
    busyActor.activeActivityId = 'activity_staged_0001';
    busyActor.locationId = 'shinobi-unknown:void';
    expect(actionOf(combatOf(sourceOfState(busy)), 'start_combat').reason).toBe(localizeM6Text('m6.reason.actorBusy'));

    // 6. no arena wins over neighbours that cannot fight, when the actor is idle and healthy.
    const noArena = stagedCombatWorld(peerIds.map(() => 'busy'));
    noArena.clock.monthIndex = 1;
    controlledOf(noArena).locationId = 'shinobi-unknown:void';
    expect(actionOf(combatOf(sourceOfState(noArena)), 'start_combat').reason).toContain('当地无可用竞技场');
  });

  it('real service month 1: everyone busy -> no opponents, combat disabled, avoid still allowed', async () => {
    const { service } = openService();
    const world = await service.create(SEED, PROFESSION);
    const actor = controlledOf(world);
    const adv = await service.execute({
      commandId: 'cmd_advance_m1',
      actorId: actor.characterId,
      expectedRevision: world.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'important-events' },
    });
    expect(adv.status).toBe('applied');
    const source = await sourceOfService(service);
    expect(source.state.clock.monthIndex).toBe(1);
    const dto = combatOf(source);
    expect(dto.opponents).toEqual([]);
    expect(dto.allies).toEqual([]);
    expect((dto.targets ?? []).length).toBeGreaterThan(0);
    const start = actionOf(dto, 'start_combat');
    expect(start.enabled).toBe(false);
    expect(start.reason).toBeTruthy();
    expect(start.reason).not.toMatch(/[A-Za-z]/);
    expect(actionOf(dto, 'avoid_conflict').enabled).toBe(true);
  });

  it('real service month 2: DTO values alone build a combat command that preflights allowed and applies', { timeout: 60_000 }, async () => {
    const { service } = openService();
    const world = await service.create(SEED, PROFESSION);
    const actorId = controlledOf(world).characterId;
    const monthOne = await service.execute({
      commandId: 'cmd_advance_m1',
      actorId,
      expectedRevision: world.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'important-events' },
    });
    expect(monthOne.status).toBe('applied');
    const monthTwo = await service.execute({
      commandId: 'cmd_advance_m2',
      actorId,
      expectedRevision: monthOne.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'important-events' },
    });
    expect(monthTwo.status).toBe('applied');

    const source = await sourceOfService(service);
    const dto = combatOf(source);
    expect(dto.monthIndex).toBe(2);
    expect(dto.arenaId).toBe('shinobi-m4:arena-p1');
    expect(dto.strikeTechniqueId).toBe('shinobi-m4:technique-basic-strike');
    expect(dto.opponents.length).toBeGreaterThan(0);
    const opponent = dto.opponents[0]!;
    const intent: UiIntent = {
      kind: 'start_combat',
      arenaId: dto.arenaId!,
      mode: 'sparring',
      objective: { kind: 'defeat' },
      allyIds: [actorId],
      opponentIds: [opponent.characterId],
      orders: [
        { condition: { kind: 'always' }, actionId: 'strike', techniqueId: dto.strikeTechniqueId },
        { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
      ],
      interruptionPolicy: 'important-events',
    };
    const command = commandOf(source.state, source.revision, intent);
    const preflight = await service.preflight(command);
    expect(preflight.status).toBe('allowed');
    expect(preflight.code).toBeNull();
    const executed = await service.execute(command);
    expect(executed.status).toBe('applied');
  });
});

/* ------------------------------------------------------------------------- */
/* Family DTO: engine succession, delegation options and revocability        */
/* ------------------------------------------------------------------------- */

describe('M6 family DTO: engine-ranked succession and executable delegations', () => {
  it('real opening: succession is empty because the engine ranks no heirs at month 0', async () => {
    const { service } = openService();
    await service.create(SEED, PROFESSION);
    const dto = familyOf(await sourceOfService(service));
    expect(dto.succession).toEqual([]);
  });

  it('succession order equals rankPoliticsSuccessionHeirs with Chinese tier labels for all four tiers', () => {
    const base = structuredClone(createM6World({ seed: SEED, registry: REGISTRY, professionId: PROFESSION }));
    const actorId = controlledOf(base).characterId;
    const others = base.characters
      .filter((character) => character.characterId !== actorId)
      .map((character) => character.characterId);
    expect(others.length).toBeGreaterThanOrEqual(6);
    for (const other of base.characters) other.status = 'living';
    const [child, grandchild, parent, sibling, socialChild, disciple] = others.slice(0, 6) as [
      typeof actorId,
      typeof actorId,
      typeof actorId,
      typeof actorId,
      typeof actorId,
      typeof actorId,
    ];
    base.parentage = [
      { childId: child, biologicalParentIds: [actorId], socialParentIds: [], establishedMonthIndex: 0 },
      { childId: grandchild, biologicalParentIds: [child], socialParentIds: [], establishedMonthIndex: 0 },
      { childId: actorId, biologicalParentIds: [parent], socialParentIds: [], establishedMonthIndex: 0 },
      { childId: sibling, biologicalParentIds: [parent], socialParentIds: [], establishedMonthIndex: 0 },
      { childId: socialChild, biologicalParentIds: [], socialParentIds: [actorId], establishedMonthIndex: 0 },
    ];
    base.completedTeachings = [
      { teacherId: actorId, learnerId: disciple, eventId: 'evt_success0001', completedMonthIndex: 0 },
    ];
    const expected = rankPoliticsSuccessionHeirs({
      characters: base.characters.map(({ characterId, status, birthMonthIndex }) => ({
        characterId,
        status,
        birthMonthIndex,
      })),
      parentage: base.parentage,
      completedTeachings: base.completedTeachings,
      relativeToId: actorId,
      excludedCharacterIds: new Set(),
    });
    const dto = familyOf(sourceOfState(base));
    expect(dto.succession.map((entry) => entry.characterId)).toEqual([child, grandchild, parent, sibling, socialChild, disciple]);
    expect(dto.succession.map((entry) => entry.characterId)).toEqual(expected.map((entry) => entry.characterId));
    expect(dto.succession.map((entry) => entry.tier)).toEqual([
      '直属后代',
      '直属后代',
      '血亲',
      '血亲',
      '社会子女',
      '弟子',
    ]);
    expect(dto.succession.map((entry) => entry.order)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const entry of dto.succession) expectChineseText(entry.label, `succession ${entry.characterId}`);
  });

  it('property: succession matches the engine ranking for generated kin and teaching relations (fast-check)', () => {
    const base = structuredClone(createM6World({ seed: SEED, registry: REGISTRY, professionId: PROFESSION }));
    const actorId = controlledOf(base).characterId;
    const ids = base.characters.map((character) => character.characterId);
    const indices = ids.map((_, index) => index);
    const otherIndices = indices.filter((index) => ids[index] !== actorId);
    expect(otherIndices.length).toBeGreaterThanOrEqual(4);
    const anyIndex = fc.constantFrom(...indices);
    const parentageArb = fc.array(
      fc.record({
        child: anyIndex,
        biological: fc.array(anyIndex, { maxLength: 2 }),
        social: fc.array(anyIndex, { maxLength: 4 }),
      }),
      { maxLength: 6 },
    );
    const teachingArb = fc.array(
      fc.record({ teacher: anyIndex, learner: anyIndex }),
      { maxLength: 6 },
    );
    const guaranteedArb = fc.tuple(
      fc.constantFrom(...otherIndices),
      fc.integer({ min: 1, max: otherIndices.length - 1 }),
    );
    fc.assert(
      fc.property(parentageArb, teachingArb, guaranteedArb, (generatedParentage, generatedTeachings, [firstIndex, offset]) => {
        const state = structuredClone(base);
        for (const character of state.characters) character.status = 'living';
        const firstId = ids[firstIndex]!;
        const secondId = ids[otherIndices[(otherIndices.indexOf(firstIndex) + offset) % otherIndices.length]!]!;
        state.parentage = [
          { childId: firstId, biologicalParentIds: [actorId], socialParentIds: [], establishedMonthIndex: 0 },
          ...generatedParentage.map((record) => ({
            childId: ids[record.child]!,
            biologicalParentIds: record.biological.map((index) => ids[index]!),
            socialParentIds: record.social.map((index) => ids[index]!),
            establishedMonthIndex: 0,
          })),
        ];
        state.completedTeachings = [
          { teacherId: actorId, learnerId: secondId, eventId: 'evt_property0001', completedMonthIndex: 0 },
          ...generatedTeachings.map((record, index) => ({
            teacherId: ids[record.teacher]!,
            learnerId: ids[record.learner]!,
            eventId: `evt_property1${index}`,
            completedMonthIndex: 0,
          })),
        ];
        const expected = rankPoliticsSuccessionHeirs({
          characters: state.characters.map(({ characterId, status, birthMonthIndex }) => ({
            characterId,
            status,
            birthMonthIndex,
          })),
          parentage: state.parentage,
          completedTeachings: state.completedTeachings,
          relativeToId: actorId,
          excludedCharacterIds: new Set(),
        });
        expect(expected.length).toBeGreaterThanOrEqual(2);
        const dto = familyOf(sourceOfState(state));
        expect(dto.succession.map((entry) => entry.characterId)).toEqual(expected.map((entry) => entry.characterId));
        expect(dto.succession.map((entry) => entry.order)).toEqual(expected.map((_, index) => index + 1));
        expect(dto.succession.map((entry) => entry.tier)).toEqual(
          expected.map((entry) => SUCCESSION_TIER_CHINESE[entry.tier]),
        );
      }),
      { seed: 20261229, numRuns: 60 },
    );
  });

  it('real service month 0: DTO values alone grant, re-read canRevoke and revoke a delegation', { timeout: 60_000 }, async () => {
    const { service } = openService();
    const world = await service.create(SEED, PROFESSION);
    const actorId = controlledOf(world).characterId;
    let source = await sourceOfService(service);
    let dto = familyOf(source);
    expect(dto.delegationOptions.minExpiresMonthIndex).toBe(0);
    expect(dto.delegationOptions.offices.length).toBeGreaterThan(0);
    const office = dto.delegationOptions.offices[0]!;
    const officePermissions = office.permissions.map((permission) => permission.id);
    expect(officePermissions.length).toBeGreaterThan(0);
    expect(officePermissions).toEqual([...officePermissions].sort());
    expect(officePermissions.every((id) => id.startsWith('account.spend:') || id.startsWith('contract.issue:'))).toBe(true);
    expectChineseText(office.label, `office ${office.officeId}`);
    for (const permission of office.permissions) expectChineseText(permission.label, `permission ${permission.id}`);
    expect(dto.delegationOptions.delegates.length).toBeGreaterThan(0);
    expect(dto.delegationOptions.delegates.some((delegate) => delegate.id === actorId)).toBe(false);
    for (const delegate of dto.delegationOptions.delegates) expectChineseText(delegate.label, `delegate ${delegate.id}`);
    const delegate = dto.delegationOptions.delegates[0]!;

    const intent: UiIntent = {
      kind: 'set_delegation',
      officeId: office.officeId,
      delegateId: delegate.id,
      permissions: officePermissions,
      expiresMonthIndex: dto.delegationOptions.minExpiresMonthIndex,
    };
    const command = commandOf(source.state, source.revision, intent);
    expect((await service.preflight(command)).status).toBe('allowed');
    expect((await service.execute(command)).status).toBe('applied');

    source = await sourceOfService(service);
    dto = familyOf(source);
    const granted = dto.delegations.find((entry) =>
      entry.officeId === office.officeId && entry.delegateCharacterId === delegate.id);
    expect(granted).toBeDefined();
    expect(granted!.canRevoke).toBe(true);
    expect(granted!.officeLabel).toBe(office.label);
    expect(granted!.permissionLabels).toEqual(office.permissions.map((permission) => permission.label));
    for (const label of granted!.permissionLabels) expectChineseText(label, `granted permission ${label}`);

    const reversedIntent: UiIntent = {
      kind: 'set_delegation',
      officeId: office.officeId,
      delegateId: delegate.id,
      permissions: [...officePermissions].reverse(),
      expiresMonthIndex: dto.delegationOptions.minExpiresMonthIndex,
    };
    const reversed = await service.preflight(commandOf(source.state, source.revision, reversedIntent));
    expect(reversed.status).toBe('rejected');
    expect(reversed.code).toBe('INVALID_COMMAND');

    const revokeIntent: UiIntent = { kind: 'revoke_delegation', delegationId: granted!.delegationId };
    const revokeCommand = commandOf(source.state, source.revision, revokeIntent);
    expect((await service.preflight(revokeCommand)).status).toBe('allowed');
    expect((await service.execute(revokeCommand)).status).toBe('applied');
    source = await sourceOfService(service);
    expect(familyOf(source).delegations.some((entry) => entry.delegationId === granted!.delegationId)).toBe(false);
  });

  it('staged: other-granted delegations cannot be revoked, lost offices cannot be revoked, village offices stay Chinese', async () => {
    const { service } = openService();
    const world = await service.create(SEED, PROFESSION);
    const staged = structuredClone(world);
    const actor = controlledOf(staged);
    const others = staged.characters.filter((character) =>
      character.characterId !== actor.characterId && character.status === 'living');
    expect(others.length).toBeGreaterThanOrEqual(2);
    const grantor = others[0]!;
    const delegate = others[1]!;
    const s2Office = staged.politics.offices.find((office) => office.officeId === 'shinobi-m3:office-authority-s2')!;
    s2Office.holderId = grantor.characterId;
    staged.politics.offices.push({
      officeId: VILLAGE_OFFICE_ID,
      settlementId: VILLAGE_SETTLEMENT_ID,
      holderId: actor.characterId,
      mutuallyExclusiveGroupId: 'shinobi-m3:authority-office',
    });
    staged.politics.delegations = [
      {
        delegationId: 'delegation_other0001',
        officeId: s2Office.officeId,
        grantorId: grantor.characterId,
        delegateId: delegate.characterId,
        permissions: ['account.spend:shinobi-m3:settlement-s2'],
        expiresMonthIndex: null,
      },
      {
        delegationId: 'delegation_lost0002',
        officeId: s2Office.officeId,
        grantorId: actor.characterId,
        delegateId: grantor.characterId,
        permissions: ['contract.issue:shinobi-m3:settlement-s2'],
        expiresMonthIndex: null,
      },
      {
        delegationId: 'delegation_village3',
        officeId: VILLAGE_OFFICE_ID,
        grantorId: actor.characterId,
        delegateId: delegate.characterId,
        permissions: [`account.spend:${VILLAGE_SETTLEMENT_ID}`, 'combat.command:shinobi-m1:location-hidden-leaf'],
        expiresMonthIndex: 3,
      },
    ];
    const dto = familyOf(sourceOfState(staged));
    const villageOffice = dto.delegationOptions.offices.find((office) => office.officeId === VILLAGE_OFFICE_ID);
    expect(villageOffice).toBeDefined();
    expect(villageOffice!.label).toBe(`${localizeM6SettlementId(VILLAGE_SETTLEMENT_ID)}职权`);
    expect(villageOffice!.label).toContain('新村');
    expect(villageOffice!.label).toContain('职权');
    expect(villageOffice!.permissions.map((permission) => permission.id)).toEqual([
      `account.spend:${VILLAGE_SETTLEMENT_ID}`,
      `contract.issue:${VILLAGE_SETTLEMENT_ID}`,
    ]);
    for (const permission of villageOffice!.permissions) expectChineseText(permission.label, `village permission`);

    const otherGranted = dto.delegations.find((entry) => entry.delegationId === 'delegation_other0001')!;
    expect(otherGranted.canRevoke).toBe(false);
    const lostOffice = dto.delegations.find((entry) => entry.delegationId === 'delegation_lost0002')!;
    expect(lostOffice.canRevoke).toBe(false);
    const villageDelegation = dto.delegations.find((entry) => entry.delegationId === 'delegation_village3')!;
    expect(villageDelegation.canRevoke).toBe(true);
    expect(villageDelegation.officeLabel).toBe(`${localizeM6SettlementId(VILLAGE_SETTLEMENT_ID)}职权`);
    expect(villageDelegation.permissionLabels).toHaveLength(2);
    expect(villageDelegation.permissionLabels[0]).toContain(localizeM6SettlementId(VILLAGE_SETTLEMENT_ID));
    expect(villageDelegation.permissionLabels[1]).toContain(localizeM6ProvinceId('shinobi-m1:location-hidden-leaf'));
    for (const label of villageDelegation.permissionLabels) expectChineseText(label, `delegation label ${label}`);
  });
});

/* ------------------------------------------------------------------------- */
/* Nations DTO: blueprints, sites, costs, research and war options           */
/* ------------------------------------------------------------------------- */

describe('M6 nations DTO: blueprints, sites, research and war options', () => {
  it('lists all 6 blueprints with content cost, upkeep, slots and required knowledge; village cost uses constants', async () => {
    const { service } = openService();
    await service.create(SEED, PROFESSION);
    const source = await sourceOfService(service);
    const dto = nationsOf(source);
    const records = PACK.blueprints();
    expect(records).toHaveLength(6);
    expect(dto.blueprints.map((entry) => entry.blueprintId)).toEqual(records.map((record) => record.blueprintId));
    for (const record of records) {
      const entry = dto.blueprints.find((candidate) => candidate.blueprintId === record.blueprintId)!;
      expect(entry.label).toBe(localizeM6BlueprintName(record.blueprintId));
      expect(numbersOf(entry.costText)).toEqual([record.buildCost.food, record.buildCost.materials]);
      expect(numbersOf(entry.upkeepText)).toEqual([record.upkeep.food, record.upkeep.materials]);
      expect(entry.slotLabels).toEqual(record.roleSlots.map(localizeM6RoleSlot));
      if (record.requiredKnowledgeId === null) {
        expect(entry.requiredKnowledge).toBeNull();
      } else {
        const knowledge = PACK.knowledgeEntry(record.requiredKnowledgeId);
        const stateKnowledge = source.queries.knowledge.find((candidate) => candidate.knowledgeId === record.requiredKnowledgeId);
        expect(entry.requiredKnowledge).toEqual({
          label: localizeM6KnowledgeName(knowledge.knowledgeId),
          known: stateKnowledge?.status === 'known',
        });
      }
      expectChineseText(entry.label, `blueprint ${entry.blueprintId}`);
      expectChineseText(entry.costText, `blueprint cost ${entry.blueprintId}`);
      expectChineseText(entry.upkeepText, `blueprint upkeep ${entry.blueprintId}`);
      if (entry.requiredKnowledge !== null) {
        expectChineseText(entry.requiredKnowledge.label, `blueprint knowledge ${entry.blueprintId}`);
      }
      for (const slot of entry.slotLabels) expectChineseText(slot, `slot ${slot}`);
    }
    expect(numbersOf(dto.villageCostText)).toEqual([
      M6_FOUNDING_COST_CURRENCY,
      M6_FOUNDING_COST_FOOD,
      M6_FOUNDING_MIGRANTS,
    ]);
    expectChineseText(dto.villageCostText, 'villageCostText');
  });

  it('knowledge entries carry research cost, prerequisite labels and Chinese status labels; lore detail follows', async () => {
    const { service } = openService();
    await service.create(SEED, PROFESSION);
    const source = await sourceOfService(service);
    const dto = nationsOf(source);
    const statusLabels: Readonly<Record<string, string>> = {
      known: localizeM6Text('m6.knowledge.statusKnown'),
      unknown: localizeM6Text('m6.knowledge.statusUnknown'),
      lost: localizeM6Text('m6.knowledge.statusLost'),
    };
    for (const entry of dto.knowledge) {
      const record = PACK.knowledgeEntry(entry.knowledgeId);
      expect(entry.statusLabel).toBe(statusLabels[entry.status]);
      expectChineseText(entry.statusLabel, `knowledge status ${entry.knowledgeId}`);
      expectChineseText(entry.label, `knowledge label ${entry.knowledgeId}`);
      if (record.researchPoints === null || record.materialsPerMonth === null) {
        expect(entry.researchCostText).toBeNull();
      } else {
        expect(entry.researchCostText).not.toBeNull();
        expect(numbersOf(entry.researchCostText!)).toEqual([record.researchPoints, record.materialsPerMonth]);
        expectChineseText(entry.researchCostText!, `research cost ${entry.knowledgeId}`);
      }
      expect(entry.prerequisiteLabels).toEqual(record.prerequisiteIds.map(localizeM6KnowledgeName));
      for (const label of entry.prerequisiteLabels) expectChineseText(label, `prerequisite ${label}`);
    }
    const lore = buildM6Domain(source, { kind: 'lore' });
    const knowledgeLore = lore.entries.filter((entry) => entry.kind === 'knowledge');
    expect(knowledgeLore).toHaveLength(dto.knowledge.length);
    for (const item of knowledgeLore) {
      const knowledge = dto.knowledge.find((entry) => entry.knowledgeId === item.id)!;
      expect(item.detail).toBe(knowledge.statusLabel);
      expect(item.label).toBe(knowledge.label);
      expectChineseText(item.detail, `lore detail ${item.id}`);
      expectChineseText(item.label, `lore label ${item.id}`);
    }
    const lostState = structuredClone(source.state);
    lostState.civics.knowledge[0]!.status = 'lost';
    const lostDto = nationsOf(sourceOfState(lostState));
    const lostEntry = lostDto.knowledge.find((entry) => entry.knowledgeId === lostState.civics.knowledge[0]!.knowledgeId)!;
    expect(lostEntry.statusLabel).toBe(localizeM6Text('m6.knowledge.statusLost'));
  });

  it('institution options list all settlements and agree with real engine preflight (natural)', { timeout: 120_000 }, async () => {
    const { service } = openService();
    await service.create(SEED, PROFESSION);
    const source = await sourceOfService(service);
    const dto = nationsOf(source);
    expect(dto.institutionSites).toHaveLength(source.queries.settlementsCivics.length);
    expect(dto.institutionSites).toHaveLength(6);
    let allowed = 0;
    let denied = 0;
    for (const site of dto.institutionSites) {
      expect(site.blueprints.map((option) => option.id)).toEqual(PACK.blueprints().map((record) => record.blueprintId));
      expectChineseText(site.label, `site ${site.settlementId}`);
      for (const option of site.blueprints) {
        const expected = await preflightAllowed(service, source.state, source.revision, {
          kind: 'found_institution',
          settlementId: site.settlementId,
          blueprintId: option.id,
        });
        expect(option.enabled, `${site.settlementId} ${option.id}`).toBe(expected);
        if (option.enabled) {
          expect(option.reason).toBeNull();
          allowed += 1;
        } else {
          expect(option.reason).toBeTruthy();
          expectChineseText(option.reason!, `institution reason ${option.id}`);
          denied += 1;
        }
        expectChineseText(option.label, `institution option ${option.id}`);
      }
    }
    expect(allowed).toBeGreaterThan(0);
    expect(denied).toBeGreaterThan(0);
    expect(dto.institutionSites[0]!.settlementId).toBe('shinobi-m3:settlement-s1');
    const rest = dto.institutionSites.slice(1).map((site) => site.settlementId);
    expect(rest).toEqual([...rest].sort());
    const action = actionOf(dto, 'found_institution');
    expect(action.enabled).toBe(true);
    expect(action.reason).toBeNull();
  });

  it('village options list all settlements and adjacent provinces, matching engine preflight (natural)', { timeout: 120_000 }, async () => {
    const { service } = openService();
    await service.create(SEED, PROFESSION);
    const source = await sourceOfService(service);
    const dto = nationsOf(source);
    expect(dto.villageSites).toHaveLength(6);
    let denied = 0;
    for (const site of dto.villageSites) {
      const settlement = source.queries.settlementsCivics.find((entry) => entry.settlementId === site.settlementId)!;
      expect(site.provinces.map((option) => option.id)).toEqual(m6AdjacentProvinces(settlement.provinceId));
      for (const option of site.provinces) {
        expectChineseText(option.label, `village province ${option.id}`);
        for (const governor of option.governors) expectChineseText(governor.label, `governor ${governor.id}`);
        const governor = option.governors[0];
        if (governor === undefined) {
          expect(option.enabled).toBe(false);
          expect(option.reason).toBeTruthy();
          denied += 1;
          continue;
        }
        const expected = await preflightAllowed(service, source.state, source.revision, {
          kind: 'found_village',
          parentSettlementId: site.settlementId,
          provinceId: option.id,
          governorCharacterId: governor.id,
        });
        expect(option.enabled, `${site.settlementId} -> ${option.id}`).toBe(expected);
        if (option.enabled) {
          expect(option.reason).toBeNull();
        } else {
          expect(option.reason).toBeTruthy();
          expectChineseText(option.reason!, `village reason ${option.id}`);
          denied += 1;
        }
      }
    }
    expect(denied).toBeGreaterThan(0);
    const action = actionOf(dto, 'found_village');
    expect(action.enabled).toBe(false);
    expect(action.reason).toBeTruthy();
  });

  it('staged: village options agree with real engine preflight with allowed and denied samples', { timeout: 120_000 }, async () => {
    const { service, store } = openService();
    const world = await service.create(SEED, PROFESSION);
    const staged = structuredClone(world);
    const actor = controlledOf(staged);
    actor.locationId = 'shinobi-m1:location-river-crossing';
    staged.economy.settlements.find((settlement) => settlement.settlementId === 'shinobi-m3:settlement-s1')!.population = 1000;
    const stagedService = serviceWithStagedState(store, staged);
    await stagedService.load(world.worldId);
    const source = sourceOfState(staged);
    const dto = nationsOf(source);
    let allowed = 0;
    let denied = 0;
    for (const site of dto.villageSites) {
      for (const option of site.provinces) {
        const governor = option.governors[0];
        expect(governor, `${site.settlementId} -> ${option.id}`).toBeDefined();
        const expected = await preflightAllowed(stagedService, source.state, source.revision, {
          kind: 'found_village',
          parentSettlementId: site.settlementId,
          provinceId: option.id,
          governorCharacterId: governor!.id,
        });
        expect(option.enabled, `${site.settlementId} -> ${option.id}`).toBe(expected);
        if (option.enabled) {
          allowed += 1;
        } else {
          denied += 1;
          expect(option.reason).toBeTruthy();
          expectChineseText(option.reason!, `village reason ${option.id}`);
        }
      }
    }
    expect(allowed).toBeGreaterThan(0);
    expect(denied).toBeGreaterThan(0);
    expect(dto.villageSites[0]!.settlementId).toBe('shinobi-m3:settlement-s1');
    const enabledProvince = dto.villageSites[0]!.provinces.find((option) => option.id === 'shinobi-m1:location-river-crossing');
    expect(enabledProvince?.enabled).toBe(true);
    expect(actionOf(dto, 'found_village').enabled).toBe(true);
  });

  it('natural opening has no running academy: researchSites is empty with the dedicated reason', async () => {
    const { service } = openService();
    await service.create(SEED, PROFESSION);
    const dto = nationsOf(await sourceOfService(service));
    expect(dto.researchSites).toEqual([]);
    const action = actionOf(dto, 'start_research');
    expect(action.enabled).toBe(false);
    expect(action.reason).toBe(localizeM6Text('m6.reason.noAcademy'));
  });

  it('staged: research options agree with real engine preflight with allowed and denied samples', { timeout: 180_000 }, async () => {
    const { service, store } = openService();
    const world = await service.create(SEED, PROFESSION);
    const actorId = controlledOf(world).characterId;
    const found = await service.execute({
      commandId: 'cmd_found_academy_1',
      actorId,
      expectedRevision: world.revision,
      kind: 'found_institution',
      payload: {
        actingCharacterId: actorId,
        settlementId: 'shinobi-m3:settlement-s1',
        blueprintId: 'shinobi-m6:blueprint-academy',
      },
    });
    expect(found.status).toBe('applied');
    const current = await sourceOfService(service);
    expect(current.state.civics.institutions).toHaveLength(1);
    const staged = structuredClone(current.state);
    const institution = staged.civics.institutions[0]!;
    expect(institution.status).toBe('active');
    institution.roles['scholar-1'] = actorId;
    const actorSkills = staged.characters.find((character) => character.characterId === actorId)!.skills as unknown as
      Record<string, { xp: number }>;
    actorSkills['taijutsu'] = { ...(actorSkills['taijutsu'] ?? { xp: 0 }), xp: 60 };
    const stagedService = serviceWithStagedState(store, staged);
    await stagedService.load(world.worldId);
    const source = sourceOfState(staged);
    const dto = nationsOf(source);
    expect(dto.researchSites).toHaveLength(1);
    const site = dto.researchSites[0]!;
    expect(site.institutionId).toBe(institution.institutionId);
    expectChineseText(site.label, 'research site label');
    expect(dto.institutions[0]!.statusLabel).toBe(localizeM6Text('m6.institutions.statusActive'));
    expectChineseText(dto.institutions[0]!.statusLabel, 'institution status');
    expect(site.knowledge).toHaveLength(source.queries.knowledge.length);
    let allowed = 0;
    let denied = 0;
    for (const option of site.knowledge) {
      expectChineseText(option.label, `research knowledge ${option.id}`);
      const expected = await preflightAllowed(stagedService, source.state, source.revision, {
        kind: 'start_research',
        institutionId: site.institutionId,
        knowledgeId: option.id,
      });
      expect(option.enabled, option.id).toBe(expected);
      if (option.enabled) {
        expect(option.reason).toBeNull();
        allowed += 1;
      } else {
        expect(option.reason).toBeTruthy();
        expectChineseText(option.reason!, `research reason ${option.id}`);
        denied += 1;
      }
    }
    expect(allowed).toBeGreaterThan(0);
    expect(denied).toBeGreaterThan(0);
    const action = actionOf(dto, 'start_research');
    expect(action.enabled).toBe(true);
    expect(action.reason).toBeNull();

    const declining = structuredClone(staged);
    declining.civics.institutions[0]!.status = 'declining';
    const decliningDto = nationsOf(sourceOfState(declining));
    expect(decliningDto.institutions[0]!.statusLabel).toBe(localizeM6Text('m6.institutions.statusDeclining'));
  });

  it('war: targets exclude the ruled nation, war enables peace and peacetime truce disables the target', { timeout: 120_000 }, async () => {
    const { service } = openService();
    const world = await service.create(SEED, PROFESSION);
    const actorId = controlledOf(world).characterId;
    let source = await sourceOfService(service);
    let dto = nationsOf(source);
    const ownNation = dto.nations.find((nation) => nation.rulerCharacterId === actorId);
    expect(ownNation).toBeDefined();
    expect(dto.warTargets.some((target) => target.id === ownNation!.nationId)).toBe(false);
    expect(dto.warTargets.length).toBeGreaterThan(0);
    let allowed = 0;
    for (const target of dto.warTargets) {
      expectChineseText(target.label, `war target ${target.id}`);
      const expected = await preflightAllowed(service, source.state, source.revision, {
        kind: 'declare_war',
        targetNationId: target.id,
      });
      expect(target.enabled, target.id).toBe(expected);
      if (target.enabled) {
        expect(target.reason).toBeNull();
        allowed += 1;
      } else {
        expect(target.reason).toBeTruthy();
        expectChineseText(target.reason!, `war reason ${target.id}`);
      }
    }
    expect(allowed).toBeGreaterThan(0);
    expect(actionOf(dto, 'declare_war').enabled).toBe(true);
    const target = dto.warTargets.find((option) => option.enabled)!;

    const warCommand = commandOf(source.state, source.revision, {
      kind: 'declare_war',
      targetNationId: target.id,
    });
    expect((await service.preflight(warCommand)).status).toBe('allowed');
    expect((await service.execute(warCommand)).status).toBe('applied');

    source = await sourceOfService(service);
    dto = nationsOf(source);
    expect(dto.wars).toHaveLength(1);
    expect(dto.wars[0]!.peace.enabled).toBe(true);
    expect(dto.wars[0]!.peace.reason).toBeNull();
    expect(actionOf(dto, 'propose_peace').enabled).toBe(true);
    const warId = dto.wars[0]!.warId;
    const atWarTarget = dto.warTargets.find((option) => option.id === target.id)!;
    expect(atWarTarget.enabled).toBe(false);
    expectChineseText(atWarTarget.reason!, `at-war reason ${atWarTarget.id}`);
    expect(await preflightAllowed(service, source.state, source.revision, {
      kind: 'declare_war',
      targetNationId: target.id,
    })).toBe(atWarTarget.enabled);

    const peaceCommand = commandOf(source.state, source.revision, { kind: 'propose_peace', warId });
    expect((await service.preflight(peaceCommand)).status).toBe('allowed');
    expect((await service.execute(peaceCommand)).status).toBe('applied');

    source = await sourceOfService(service);
    dto = nationsOf(source);
    expect(dto.wars).toEqual([]);
    const truceTarget = dto.warTargets.find((option) => option.id === target.id)!;
    expect(truceTarget.enabled).toBe(false);
    expect(truceTarget.reason).toBe(localizeM6Text('m6.reason.warTruceActive'));
    expectChineseText(truceTarget.reason!, 'truce reason');
    expect(await preflightAllowed(service, source.state, source.revision, {
      kind: 'declare_war',
      targetNationId: target.id,
    })).toBe(false);
    const declareAction = actionOf(dto, 'declare_war');
    expect(declareAction.enabled).toBe(false);
    expect(declareAction.reason).toBeTruthy();
    expect(actionOf(dto, 'propose_peace')).toEqual({
      kind: 'propose_peace',
      enabled: false,
      reason: expect.any(String),
    });
  });
});

/* ------------------------------------------------------------------------- */
/* D63: M6 creation DTO historical starts (D59 helpers)                       */
/* ------------------------------------------------------------------------- */

describe('M11 D63: M6 creation DTO exposes the D59 historical starts and no scenarios', () => {
  const state = createM6World({ seed: SEED, registry: REGISTRY, professionId: PROFESSION });
  const source = sourceOfState(state);
  const expectedMonths = [0, 60, 120, 180, 240];

  it('lists 0/60/120/180/240 with Chinese labels, defaults to m9 and keeps scenarios empty', () => {
    const dto = buildM6Domain(source, { kind: 'creation' });
    expect(dto.domain).toBe('creation');
    expect(dto.scope).toBeNull();
    expect(dto.defaultProfile).toBe('m9');
    expect(dto.historicalStarts.map((entry) => entry.months)).toEqual(expectedMonths);
    expect(dto.historicalStarts).toHaveLength(5);
    for (const entry of dto.historicalStarts) {
      expectChineseText(entry.label, `historical start ${entry.months}`);
      expect(entry.label).toContain(String(entry.months));
    }
    expect(dto.scenarios).toEqual([]);
    expect(dto.professions).toHaveLength(4);
  });

  it('property: arbitrary creation queries keep the same historical starts and empty scenarios (fast-check)', () => {
    const queryArb = fc.record({
      targetId: fc.option(fc.string(), { nil: null }),
      section: fc.option(fc.string(), { nil: null }),
      page: fc.integer({ min: 0, max: 5 }),
      pageSize: fc.integer({ min: 1, max: 50 }),
    });
    fc.assert(
      fc.property(queryArb, (query) => {
        const dto = buildM6Domain(source, { kind: 'creation', ...query });
        expect(dto.historicalStarts.map((entry) => entry.months)).toEqual(expectedMonths);
        for (const entry of dto.historicalStarts) {
          expectChineseText(entry.label, `historical start ${entry.months}`);
        }
        expect(dto.scenarios).toEqual([]);
      }),
      { numRuns: 15, seed: 20261230 },
    );
  });
});

