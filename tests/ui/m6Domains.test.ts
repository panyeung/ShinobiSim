import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import { localizeM6Text } from '../../src/app/m6Localization';
import { m5ArenaIdForProvince } from '../../src/app/m5App';
import { openM6SaveStore, type M6SaveStore } from '../../src/persistence/m6Store';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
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
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import type { M6NonAdvanceCommand } from '../../src/workers/m6Protocol';
import { M6EngineService } from '../../src/workers/m6EngineService';
import type { SessionScope } from '../../src/ui/model';
import type { CombatDomainDto } from '../../src/ui/domains';
import type { UiIntent } from '../../src/ui/intents';
import { buildM6IntentCommand } from '../../src/ui/adapters/m6';
import { buildM6Domain, type M6DomainSource } from '../../src/ui/adapters/m6Domains';

/* ------------------------------------------------------------------------- */
/* Real M6 service fixtures                                                  */
/* ------------------------------------------------------------------------- */

const NOW = () => 5_000;
const REGISTRY = createM6ContentRegistry();
const SEED = 'm11-a1-m6-adapter';
const PROFESSION = 'shinobi-m5:profession-1';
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
