import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  advanceM5Month,
  executeM5Command,
} from '../../src/simulation/core/m5Engine';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { createM5WorldStateSchema, M5_OFFICE_PROVINCE_BY_ID, hashM5WorldState } from '../../src/simulation/core/m5State';
import { M5RunArchiveTracker } from '../../tools/m5-harness';
import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import {
  M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';

const REGISTRY = createM5ContentRegistry();
const SCHEMA = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const BASE_WORLD = createM5World({ seed: 'm5-succession-property', registry: REGISTRY, professionId: 'shinobi-m5:profession-4' });
const HIDDEN_LEAF = 'shinobi-m1:location-hidden-leaf';
const ARENA_P1 = 'shinobi-m4:arena-p1';
const BASIC_M5_TECHNIQUE = 'shinobi-m5:technique-01';

type ActorId = M5WorldState['characters'][number]['characterId'];
type Parentage = M5WorldState['parentage'][number];
type CompletedTeaching = M5WorldState['completedTeachings'][number];
type Tier = 'descendant' | 'blood' | 'social' | 'disciple';
type LooseEvent = { readonly type: string; readonly payload?: Record<string, unknown>; readonly budgetClass?: string };

const asActorId = (id: string): ActorId => id as ActorId;

function assertValid(state: M5WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function setLifeStreamRoll(state: M5WorldState, characterId: string, predicate: (roll: number) => boolean): void {
  const limit = 2 ** 53;
  const cutoff = limit - (limit % 10_000);
  let encoded: string | null = null;
  for (let candidate = 1n; candidate < 2_000_000n; candidate += 1n) {
    const next = splitmix64Next(candidate);
    const value = Number(next.value >> 11n);
    if (value >= cutoff) continue;
    if (predicate(value % 10_000)) {
      encoded = candidate.toString(16).padStart(16, '0');
      break;
    }
  }
  if (encoded === null) throw new Error(`no RNG state found for ${characterId}`);
  state.rng = rngSnapshotSchema.parse({
    ...state.rng,
    streams: { ...state.rng.streams, [`character.life.${characterId}`]: encoded },
  });
}

function forceMortality(state: M5WorldState, dyingCharacterIds: readonly string[]): void {
  const dying = new Set(dyingCharacterIds);
  for (const character of state.characters) {
    setLifeStreamRoll(
      state,
      String(character.characterId),
      dying.has(String(character.characterId)) ? (roll) => roll < 50 : (roll) => roll >= 9_000,
    );
  }
}

interface OracleCandidate {
  readonly characterId: string;
  readonly tier: Tier;
  readonly distance: number;
  readonly birthMonthIndex: number;
}

const TIER_ORDER: Readonly<Record<Tier, number>> = { descendant: 0, blood: 1, social: 2, disciple: 3 };

function descendantDistancesOracle(parentage: readonly Parentage[], ancestorId: string): Map<string, number> {
  const childrenByParent = new Map<string, string[]>();
  for (const record of parentage) {
    for (const parentId of record.biologicalParentIds) {
      const parent = String(parentId);
      const children = childrenByParent.get(parent) ?? [];
      children.push(String(record.childId));
      childrenByParent.set(parent, children);
    }
  }
  const distances = new Map<string, number>();
  let frontier = childrenByParent.get(ancestorId) ?? [];
  let distance = 1;
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const childId of frontier) {
      if (childId === ancestorId || distances.has(childId)) continue;
      distances.set(childId, distance);
      next.push(...(childrenByParent.get(childId) ?? []));
    }
    frontier = next;
    distance += 1;
  }
  return distances;
}

function bloodRelativeDistancesOracle(parentage: readonly Parentage[], originId: string): Map<string, number> {
  const neighbours = new Map<string, string[]>();
  const link = (left: string, right: string): void => {
    const adjacent = neighbours.get(left) ?? [];
    adjacent.push(right);
    neighbours.set(left, adjacent);
  };
  for (const record of parentage) {
    for (const parentId of record.biologicalParentIds) {
      link(String(record.childId), String(parentId));
      link(String(parentId), String(record.childId));
    }
  }
  const distances = new Map<string, number>();
  let frontier = neighbours.get(originId) ?? [];
  let distance = 1;
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const characterId of frontier) {
      if (characterId === originId || distances.has(characterId)) continue;
      distances.set(characterId, distance);
      next.push(...(neighbours.get(characterId) ?? []));
    }
    frontier = next;
    distance += 1;
  }
  return distances;
}

/**
 * Test-local oracle re-derived from the approved design ranking, independent of
 * the production selector: descendant > blood > social > disciple, then
 * parentage distance, oldest birthMonthIndex, lowest stable character ID.
 */
function oracleCandidates(
  state: Pick<M5WorldState, 'characters' | 'parentage' | 'completedTeachings'>,
  relativeToId: string,
  excludedCharacterIds: ReadonlySet<string>,
): readonly OracleCandidate[] {
  const byId = new Map<string, { status: string; birthMonthIndex: number }>();
  for (const character of state.characters) {
    byId.set(String(character.characterId), { status: character.status, birthMonthIndex: character.birthMonthIndex });
  }
  const best = new Map<string, OracleCandidate>();
  const consider = (characterId: string, tier: Tier, distance: number): void => {
    if (characterId === relativeToId || excludedCharacterIds.has(characterId)) return;
    const character = byId.get(characterId);
    if (!character || character.status !== 'living') return;
    const candidate: OracleCandidate = {
      characterId,
      tier,
      distance,
      birthMonthIndex: character.birthMonthIndex,
    };
    const existing = best.get(characterId);
    const compare = (left: OracleCandidate, right: OracleCandidate): number =>
      TIER_ORDER[left.tier] - TIER_ORDER[right.tier]
      || left.distance - right.distance
      || left.birthMonthIndex - right.birthMonthIndex
      || compareStableIds(left.characterId, right.characterId);
    if (!existing || compare(candidate, existing) < 0) best.set(characterId, candidate);
  };
  const descendants = descendantDistancesOracle(state.parentage, relativeToId);
  for (const [characterId, distance] of descendants) consider(characterId, 'descendant', distance);
  for (const [characterId, distance] of bloodRelativeDistancesOracle(state.parentage, relativeToId)) {
    if (!descendants.has(characterId)) consider(characterId, 'blood', distance);
  }
  for (const record of state.parentage) {
    if (record.socialParentIds.some((parentId) => String(parentId) === relativeToId)) {
      consider(String(record.childId), 'social', 1);
    }
  }
  for (const record of state.completedTeachings) {
    if (String(record.teacherId) === relativeToId && String(record.learnerId) !== relativeToId) {
      consider(String(record.learnerId), 'disciple', 0);
    }
  }
  return [...best.values()].sort((left, right) =>
    TIER_ORDER[left.tier] - TIER_ORDER[right.tier]
    || left.distance - right.distance
    || left.birthMonthIndex - right.birthMonthIndex
    || compareStableIds(left.characterId, right.characterId));
}

function oracleHeir(
  state: Pick<M5WorldState, 'characters' | 'parentage' | 'completedTeachings'>,
  relativeToId: string,
  excludedCharacterIds: ReadonlySet<string>,
): string | null {
  return oracleCandidates(state, relativeToId, excludedCharacterIds)[0]?.characterId ?? null;
}

function eligiblePool(state: M5WorldState): string[] {
  const controlledId = String(state.politics.controlledCharacterId!);
  const special = new Set<string>([
    ...state.politics.offices.map((office) => office.holderId).filter((id): id is ActorId => id !== null).map(String),
    ...state.politics.clans.map((clan) => clan.leaderCharacterId).filter((id): id is ActorId => id !== null).map(String),
  ]);
  return state.characters
    .filter((character) => String(character.characterId) !== controlledId && !special.has(String(character.characterId)))
    .map((character) => String(character.characterId))
    .sort(compareStableIds);
}

function markDeceased(state: M5WorldState, characterIds: readonly string[]): void {
  const wanted = new Set(characterIds);
  for (const character of state.characters) {
    if (!wanted.has(String(character.characterId))) continue;
    character.status = 'deceased';
    character.deathMonthIndex = 0;
    character.deathCause = 'age';
    character.activeActivityId = null;
    character.goalIds = [];
  }
  for (const goal of state.goals) {
    if (wanted.has(String(goal.actorId)) && goal.status === 'open') goal.status = 'cancelled';
  }
  for (const characterId of wanted) {
    const health = state.healthByCharacterId[characterId];
    if (!health) continue;
    health.vitality = 0;
    health.energy = 0;
    health.injuries = [];
    health.captivity = null;
    health.lastEscapeAttemptMonthIndex = null;
    health.lastCaptivityExitMonthIndex = null;
  }
}

function teachingRecord(teacherId: string, learnerId: string, index: number): CompletedTeaching {
  return {
    teacherId: asActorId(teacherId),
    learnerId: asActorId(learnerId),
    eventId: formatSequenceId('evt', 900_000 + index),
    completedMonthIndex: 0,
  } as unknown as CompletedTeaching;
}

function parentageRecord(childId: string, biologicalParentIds: readonly string[], socialParentIds: readonly string[]): Parentage {
  return {
    childId: asActorId(childId),
    biologicalParentIds: biologicalParentIds.map(asActorId),
    socialParentIds: socialParentIds.map(asActorId),
    establishedMonthIndex: 0,
  } as unknown as Parentage;
}

type Scenario =
  | 'descendants'
  | 'blood'
  | 'social'
  | 'disciples-only'
  | 'mixed'
  | 'no-heir'
  | 'same-month-excluded'
  | 'deceased-excluded';

function buildGeneratedWorld(input: {
  readonly scenario: Scenario;
  readonly rotation: number;
  readonly focusMode: 'none' | 'controlled' | 'other';
  readonly extraDisciples: number;
  readonly extraDeceased: number;
}): { readonly state: M5WorldState; readonly controlledId: string; readonly sameMonthDeathIds: string[] } {
  const state = structuredClone(BASE_WORLD);
  const controlledId = String(state.politics.controlledCharacterId!);
  state.sandbox = { settingsVersion: 1, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP };
  state.parentage = [];
  state.completedTeachings = [];
  const pool = eligiblePool(state);
  const rotated = pool.map((_, index) => pool[(index + input.rotation) % pool.length]!);
  const pick = (offset: number): string => rotated[offset % rotated.length]!;
  const records: Parentage[] = [];
  const teachings: CompletedTeaching[] = [];
  const preDeceased: string[] = [];
  const sameMonthDeathIds: string[] = [];
  const childIds = new Set<string>();
  let cursor = 0;
  const nextId = (): string => pick(cursor++);
  const addParentage = (childId: string, biologicalParentIds: readonly string[], socialParentIds: readonly string[]): void => {
    if (childIds.has(childId)) return;
    childIds.add(childId);
    records.push(parentageRecord(childId, biologicalParentIds, socialParentIds));
  };
  const addDisciple = (learnerId: string): void => {
    if (learnerId === controlledId) return;
    if (teachings.some((record) => String(record.learnerId) === learnerId)) return;
    teachings.push(teachingRecord(controlledId, learnerId, teachings.length + 1));
  };

  if (input.scenario === 'descendants') {
    const child = nextId();
    addParentage(child, [controlledId], []);
    const grandchild = nextId();
    if (!childIds.has(grandchild)) addParentage(grandchild, [child], []);
  } else if (input.scenario === 'blood') {
    const parent = nextId();
    addParentage(controlledId, [parent], []);
  } else if (input.scenario === 'social') {
    const socialChild = nextId();
    addParentage(socialChild, [], [controlledId]);
  } else if (input.scenario === 'disciples-only') {
    addDisciple(nextId());
  } else if (input.scenario === 'mixed') {
    const child = nextId();
    const blood = nextId();
    const socialChild = nextId();
    const disciple = nextId();
    addParentage(child, [controlledId], []);
    addParentage(controlledId, [blood], []);
    addParentage(socialChild, [], [controlledId]);
    addDisciple(disciple);
  } else if (input.scenario === 'same-month-excluded') {
    const child = nextId();
    const disciple = nextId();
    addParentage(child, [controlledId], []);
    addDisciple(disciple);
    sameMonthDeathIds.push(child);
  } else if (input.scenario === 'deceased-excluded') {
    const child = nextId();
    const disciple = nextId();
    addParentage(child, [controlledId], []);
    addDisciple(disciple);
    preDeceased.push(child);
  }

  for (let index = 0; index < input.extraDisciples; index += 1) addDisciple(nextId());
  for (let index = 0; index < input.extraDeceased; index += 1) {
    const candidate = rotated[(rotated.length - 1 - index + rotated.length) % rotated.length]!;
    if (candidate === controlledId || sameMonthDeathIds.includes(candidate)) continue;
    if (!preDeceased.includes(candidate)) preDeceased.push(candidate);
  }
  const preDeceasedFiltered = preDeceased.filter((id) => !sameMonthDeathIds.includes(id));
  markDeceased(state, preDeceasedFiltered);

  state.parentage = records;
  state.completedTeachings = teachings;
  const otherFocusId = rotated.find((id) =>
    id !== controlledId && !preDeceasedFiltered.includes(id) && !sameMonthDeathIds.includes(id));
  state.focusCharacterId = input.focusMode === 'controlled'
    ? asActorId(controlledId)
    : input.focusMode === 'other' && otherFocusId !== undefined
      ? asActorId(otherFocusId)
      : null;
  return { state, controlledId, sameMonthDeathIds };
}

function looseEvents(events: readonly M5ArchiveEvent[]): readonly LooseEvent[] {
  return events as unknown as readonly LooseEvent[];
}

function relevantEvents(events: readonly M5ArchiveEvent[]): readonly LooseEvent[] {
  return looseEvents(events).filter((event) =>
    ['character_died', 'controlled_character_changed', 'legacy_focus_changed'].includes(event.type));
}

function freshEngineSession(seed: string) {
  let state = createM5World({ seed, registry: REGISTRY, professionId: 'shinobi-m5:profession-4' });
  const tracker = new M5RunArchiveTracker(state);
  return {
    get state(): M5WorldState {
      return state;
    },
    apply(kind: string, payload: Record<string, unknown>, commandId: string) {
      const outcome = executeM5Command(state, {
        commandId,
        actorId: String(state.politics.controlledCharacterId!),
        expectedRevision: state.revision,
        kind,
        payload,
      }, tracker.currentArchive(state));
      if (outcome.result.status !== 'applied') {
        throw new Error(`${commandId} rejected: ${outcome.result.status === 'rejected' ? `${outcome.result.code} ${outcome.result.message}` : outcome.result.status}`);
      }
      tracker.onCommand(outcome.result.events as never);
      state = outcome.state;
      return outcome;
    },
    advance(interruptionPolicy: 'none' | 'important-events' = 'none') {
      const outcome = advanceM5Month({ state, archive: tracker.nextArchive(state), interruptionPolicy });
      if (outcome.result.status === 'rejected') {
        throw new Error(`month rejected: ${outcome.result.code} ${outcome.result.message}`);
      }
      tracker.onAdvanceMonth(outcome.result.events as never);
      state = outcome.state;
      return outcome;
    },
  };
}

describe('M5 controlled-character succession', () => {
  it('playtest F1 regression: a living completed-teaching disciple inherits after a shortened-lifespan controlled death', () => {
    const session = freshEngineSession('m5-campaign-1');
    const controlledId = String(session.state.politics.controlledCharacterId!);
    const riverCrossing = 'shinobi-m1:location-river-crossing';
    session.apply('start_free_travel', { actingCharacterId: controlledId, destinationProvinceId: riverCrossing }, 'cmd-f1-travel');
    while (session.state.characters.find((character) => String(character.characterId) === controlledId)!.activeActivityId !== null) {
      session.advance();
    }
    session.apply('start_training', { actingCharacterId: controlledId, skillId: 'taijutsu' }, 'cmd-f1-train');
    while (session.state.characters.find((character) => String(character.characterId) === controlledId)!.activeActivityId !== null) {
      session.advance();
    }
    while (session.state.clock.monthIndex < 4) session.advance();
    const teacher = session.state.characters.find((character) => String(character.characterId) === controlledId)!;
    const learner = session.state.characters
      .filter((character) =>
        character.status === 'living'
        && String(character.characterId) !== controlledId
        && character.locationId === teacher.locationId
        && character.activeActivityId === null
        && character.skills.taijutsu !== undefined)
      .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))[0];
    expect(learner).toBeDefined();
    if (learner === undefined) return;
    const learnerId = String(learner.characterId);
    session.apply('start_teaching', { teacherId: controlledId, learnerId, skillId: 'taijutsu' }, 'cmd-f1-teach');
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const currentTeacher = session.state.characters.find((character) => String(character.characterId) === controlledId)!;
      if (currentTeacher.activeActivityId === null
        && session.state.completedTeachings.some((record) =>
          String(record.teacherId) === controlledId && String(record.learnerId) === learnerId)) break;
      session.advance();
    }
    expect(session.state.completedTeachings.some((record) =>
      String(record.teacherId) === controlledId && String(record.learnerId) === learnerId)).toBe(true);
    expect(session.state.characters.find((character) => String(character.characterId) === learnerId)!.status).toBe('living');

    session.apply('set_sandbox_settings', {
      actingCharacterId: controlledId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-f1-sandbox');
    session.apply('set_focus', { characterId: controlledId }, 'cmd-f1-focus');
    const preDeath = session.state;
    forceMortality(preDeath, [controlledId]);
    const outcome = session.advance('important-events');
    expect(outcome.result.status).toBe('interrupted');
    if (outcome.result.status !== 'interrupted') return;
    expect(outcome.result.pauseReason).toBe('CONTROLLED_CHARACTER_DIED');
    expect(outcome.state.politics.controlledCharacterId === null ? null : String(outcome.state.politics.controlledCharacterId))
      .toBe(learnerId);
    expect(outcome.state.focusCharacterId === null ? null : String(outcome.state.focusCharacterId)).toBe(learnerId);
    const events = looseEvents(outcome.result.events as unknown as M5ArchiveEvent[]);
    const relevant = events.filter((event) =>
      ['character_died', 'controlled_character_changed', 'legacy_focus_changed'].includes(event.type));
    expect(relevant.filter((event) => event.type === 'controlled_character_changed')).toEqual([
      expect.objectContaining({
        budgetClass: 'politics_monthly',
        payload: { previousCharacterId: controlledId, nextCharacterId: learnerId, reason: 'succession' },
      }),
    ]);
    expect(relevant.filter((event) => event.type === 'legacy_focus_changed')).toEqual([
      expect.objectContaining({
        payload: { previousId: controlledId, currentId: learnerId, reason: 'succession' },
      }),
    ]);
    const deathIndex = events.findIndex((event) => event.type === 'character_died'
      && event.payload?.characterId === controlledId);
    const controlledIndex = events.findIndex((event) => event.type === 'controlled_character_changed');
    const focusIndex = events.findIndex((event) => event.type === 'legacy_focus_changed');
    expect(deathIndex).toBeGreaterThanOrEqual(0);
    expect(controlledIndex).toBeGreaterThan(deathIndex);
    expect(focusIndex).toBeGreaterThan(controlledIndex);
  }, 120_000);

  it('playtest F1 no-heir regression: controlled death without an eligible heir enters observer mode with ordered events', () => {
    const session = freshEngineSession('m5-campaign-1');
    const controlledId = String(session.state.politics.controlledCharacterId!);
    session.apply('set_sandbox_settings', {
      actingCharacterId: controlledId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-f1-nohair-sandbox');
    session.apply('set_focus', { characterId: controlledId }, 'cmd-f1-nohair-focus');
    forceMortality(session.state, [controlledId]);
    const outcome = session.advance('important-events');
    expect(outcome.result.status).toBe('interrupted');
    if (outcome.result.status !== 'interrupted') return;
    expect(outcome.result.pauseReason).toBe('CONTROLLED_CHARACTER_DIED');
    expect(outcome.state.politics.controlledCharacterId).toBeNull();
    expect(outcome.state.focusCharacterId).toBeNull();
    const events = looseEvents(outcome.result.events as unknown as M5ArchiveEvent[]);
    const relevant = events.filter((event) =>
      ['character_died', 'controlled_character_changed', 'legacy_focus_changed'].includes(event.type));
    expect(relevant.filter((event) => event.type === 'controlled_character_changed')).toEqual([
      expect.objectContaining({
        budgetClass: 'politics_monthly',
        payload: { previousCharacterId: controlledId, nextCharacterId: null, reason: 'succession' },
      }),
    ]);
    expect(relevant.filter((event) => event.type === 'legacy_focus_changed')).toEqual([
      expect.objectContaining({
        payload: { previousId: controlledId, currentId: null, reason: 'no_eligible_heir' },
      }),
    ]);
    const deathIndex = events.findIndex((event) => event.type === 'character_died'
      && event.payload?.characterId === controlledId);
    const controlledIndex = events.findIndex((event) => event.type === 'controlled_character_changed');
    const focusIndex = events.findIndex((event) => event.type === 'legacy_focus_changed');
    expect(deathIndex).toBeGreaterThanOrEqual(0);
    expect(controlledIndex).toBeGreaterThan(deathIndex);
    expect(focusIndex).toBeGreaterThan(controlledIndex);
  }, 120_000);

  it('property: controlled death picks the independent oracle heir (or observer) and orders control before focus', () => {
    const scenarios: readonly Scenario[] = [
      'descendants', 'blood', 'social', 'disciples-only', 'mixed', 'no-heir', 'same-month-excluded', 'deceased-excluded',
    ];
    const coverage = {
      disciplesOnly: 0,
      descendants: 0,
      blood: 0,
      social: 0,
      discipleHeir: 0,
      mixedTiers: 0,
      noHeir: 0,
      sameMonthExcluded: 0,
      deceasedExcluded: 0,
      focusMirrorSuccession: 0,
    };
    fc.assert(fc.property(
      fc.constantFrom(...scenarios),
      fc.integer({ min: 0, max: 100_000 }),
      fc.constantFrom<'none' | 'controlled' | 'other'>('none', 'controlled', 'other'),
      fc.integer({ min: 0, max: 2 }),
      fc.integer({ min: 0, max: 2 }),
      (scenario, random, focusMode, extraDisciples, extraDeceased) => {
        const input = buildGeneratedWorld({
          scenario,
          rotation: random,
          focusMode,
          extraDisciples,
          extraDeceased,
        });
        const preDeceasedIds = new Set(input.state.characters
          .filter((character) => character.status === 'deceased')
          .map((character) => String(character.characterId)));
        const sameMonthDeathIds = new Set(input.sameMonthDeathIds);
        const focusBefore = input.state.focusCharacterId === null ? null : String(input.state.focusCharacterId);
        const ranked = oracleCandidates(input.state, input.controlledId, sameMonthDeathIds);
        const expectedHeir = ranked[0]?.characterId ?? null;
        const eligibleTiers = new Set(ranked.map((candidate) => candidate.tier));

        forceMortality(input.state, [input.controlledId, ...input.sameMonthDeathIds]);
        const tracker = new M5RunArchiveTracker(input.state);
        const outcome = advanceM5Month({
          state: input.state,
          archive: tracker.nextArchive(input.state),
          interruptionPolicy: 'none',
        });
        if (outcome.result.status === 'rejected') {
          throw new Error(`month rejected: ${outcome.result.code} ${outcome.result.message}`);
        }
        expect(outcome.result.status).toBe('applied');
        assertValid(outcome.state);
        const events = looseEvents(outcome.result.events as unknown as M5ArchiveEvent[]);
        const afterControlled = outcome.state.politics.controlledCharacterId === null
          ? null
          : String(outcome.state.politics.controlledCharacterId);

        expect(afterControlled).toBe(expectedHeir);
        if (expectedHeir === null) {
          coverage.noHeir += 1;
        } else {
          expect(afterControlled).not.toBe(input.controlledId);
          expect(sameMonthDeathIds.has(afterControlled!)).toBe(false);
          expect(preDeceasedIds.has(afterControlled!)).toBe(false);
          const successor = outcome.state.characters.find((character) => String(character.characterId) === afterControlled)!;
          expect(successor.status).toBe('living');
        }
        if (eligibleTiers.size > 0 && eligibleTiers.size === 1 && eligibleTiers.has('disciple')) coverage.disciplesOnly += 1;
        if (eligibleTiers.has('descendant')) coverage.descendants += 1;
        if (eligibleTiers.has('blood')) coverage.blood += 1;
        if (eligibleTiers.has('social')) coverage.social += 1;
        if (eligibleTiers.size >= 2) coverage.mixedTiers += 1;
        if (ranked[0]?.tier === 'disciple') coverage.discipleHeir += 1;
        if (scenario === 'deceased-excluded') coverage.deceasedExcluded += 1;
        if (scenario === 'same-month-excluded') coverage.sameMonthExcluded += 1;

        const filtered = relevantEvents(events as unknown as M5ArchiveEvent[]);
        const controlledEvents = filtered.filter((event) => event.type === 'controlled_character_changed');
        expect(controlledEvents).toHaveLength(1);
        const controlledEvent = controlledEvents[0]!;
        expect(controlledEvent.budgetClass).toBe('politics_monthly');
        expect(controlledEvent.payload).toEqual({
          previousCharacterId: input.controlledId,
          nextCharacterId: expectedHeir,
          reason: 'succession',
        });
        const deathIndex = events.findIndex((event) => event.type === 'character_died'
          && event.payload?.characterId === input.controlledId);
        const controlledIndex = events.findIndex((event) => event.type === 'controlled_character_changed');
        expect(deathIndex).toBeGreaterThanOrEqual(0);
        expect(controlledIndex).toBeGreaterThan(deathIndex);

        const focusEvents = filtered.filter((event) => event.type === 'legacy_focus_changed');
        if (focusBefore === input.controlledId) {
          expect(focusEvents).toHaveLength(1);
          const focusEvent = focusEvents[0]!;
          expect(focusEvent.payload).toEqual({
            previousId: input.controlledId,
            currentId: expectedHeir,
            reason: expectedHeir === null ? 'no_eligible_heir' : 'succession',
          });
          const focusIndex = events.findIndex((event) => event.type === 'legacy_focus_changed');
          expect(focusIndex).toBeGreaterThan(controlledIndex);
          expect(outcome.state.focusCharacterId === null ? null : String(outcome.state.focusCharacterId)).toBe(expectedHeir);
          coverage.focusMirrorSuccession += 1;
        } else {
          expect(focusEvents).toHaveLength(0);
          expect(outcome.state.focusCharacterId === null ? null : String(outcome.state.focusCharacterId)).toBe(focusBefore);
        }
      },
    ), { seed: 20261217, numRuns: 32 });

    expect(coverage.disciplesOnly).toBeGreaterThan(0);
    expect(coverage.descendants).toBeGreaterThan(0);
    expect(coverage.blood).toBeGreaterThan(0);
    expect(coverage.social).toBeGreaterThan(0);
    expect(coverage.discipleHeir).toBeGreaterThan(0);
    expect(coverage.mixedTiers).toBeGreaterThan(0);
    expect(coverage.noHeir).toBeGreaterThan(0);
    expect(coverage.sameMonthExcluded).toBeGreaterThan(0);
    expect(coverage.deceasedExcluded).toBeGreaterThan(0);
    expect(coverage.focusMirrorSuccession).toBeGreaterThan(0);
  }, 120_000);

  it('repeats the same controlled death deterministically for the same state and seed', () => {
    const first = buildGeneratedWorld({
      scenario: 'disciples-only', rotation: 11, focusMode: 'controlled', extraDisciples: 0, extraDeceased: 1,
    });
    const second = structuredClone(first);
    forceMortality(first.state, [first.controlledId]);
    forceMortality(second.state, [second.controlledId]);
    const firstOutcome = advanceM5Month({
      state: first.state,
      archive: new M5RunArchiveTracker(first.state).nextArchive(first.state),
      interruptionPolicy: 'none',
    });
    const secondOutcome = advanceM5Month({
      state: second.state,
      archive: new M5RunArchiveTracker(second.state).nextArchive(second.state),
      interruptionPolicy: 'none',
    });
    if (firstOutcome.result.status === 'rejected') {
      throw new Error(`first month rejected: ${firstOutcome.result.code} ${firstOutcome.result.message}`);
    }
    expect(firstOutcome.result.status).toBe('applied');
    if (secondOutcome.result.status === 'rejected') {
      throw new Error(`second month rejected: ${secondOutcome.result.code} ${secondOutcome.result.message}`);
    }
    expect(secondOutcome.result.status).toBe('applied');
    if (firstOutcome.result.status !== 'applied' || secondOutcome.result.status !== 'applied') return;
    expect(hashM5WorldState(firstOutcome.state)).toBe(hashM5WorldState(secondOutcome.state));
    expect(relevantEvents(firstOutcome.result.events as unknown as M5ArchiveEvent[]))
      .toEqual(relevantEvents(secondOutcome.result.events as unknown as M5ArchiveEvent[]));
  }, 120_000);

  function makeCombatState(state: M5WorldState): {
    readonly state: M5WorldState;
    readonly allyId: string;
    readonly opponentId: string;
    readonly extraOpponentId: string;
    readonly heirCandidateId: string;
  } {
    const allyId = String(state.politics.controlledCharacterId!);
    const others = state.characters
      .filter((character) => character.status === 'living' && String(character.characterId) !== allyId)
      .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
    const opponent = others[0]!;
    const extra = others[1]!;
    const heirCandidate = others[2]!;
    const combatants = new Set([allyId, String(opponent.characterId), String(extra.characterId)]);
    for (const character of state.characters) {
      if (combatants.has(String(character.characterId))) {
        character.locationId = HIDDEN_LEAF;
        character.activeActivityId = null;
      }
    }
    state.activities = state.activities.filter((activity) => !combatants.has(String(activity.actorId)));
    for (const characterId of combatants) {
      const health = state.healthByCharacterId[characterId]!;
      health.vitality = 1_000;
      health.energy = 1_000;
      health.injuries = [];
      health.captivity = null;
      health.lastEscapeAttemptMonthIndex = null;
      health.lastCaptivityExitMonthIndex = null;
    }
    state.healthByCharacterId[String(opponent.characterId)]!.vitality = 1;
    state.healthByCharacterId[String(opponent.characterId)]!.energy = 0;
    return {
      state,
      allyId,
      opponentId: String(opponent.characterId),
      extraOpponentId: String(extra.characterId),
      heirCandidateId: String(heirCandidate.characterId),
    };
  }

  function combatPayload(allyId: string, opponentId: string, extraOpponentId: string) {
    return {
      arenaId: ARENA_P1,
      mode: 'hostile',
      objective: { kind: 'defeat' },
      allyIds: [allyId],
      opponentIds: [opponentId, extraOpponentId].sort(compareStableIds),
      ordersByCharacterId: {
        [allyId]: [
          { condition: { kind: 'always' }, actionId: 'finish', techniqueId: null },
          { condition: { kind: 'always' }, actionId: 'strike', techniqueId: BASIC_M5_TECHNIQUE },
          { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
        ],
      },
      interruptionPolicy: 'none',
    };
  }

  it('property: combat death path mirrors focus succession with ordered legacy_focus_changed and no control event for non-controlled deaths', () => {
    // A controlled-character combat command requires a living controlled ally;
    // the reachable combat death is an NPC opponent (controlled cannot be finished
    // by the frozen M4 command schema). Focus mirror rules are the same for both.
    const base = (() => {
      const state = structuredClone(BASE_WORLD);
      const outcome = advanceM5Month({
        state,
        archive: new M5RunArchiveTracker(state).nextArchive(state),
        interruptionPolicy: 'none',
      });
      if (outcome.result.status !== 'applied') throw new Error('base month failed');
      return outcome.state;
    })();

    const coverage = {
      focusedDeathWithHeir: 0,
      focusedDeathNoHeir: 0,
      nonFocusedDeath: 0,
    };

    fc.assert(fc.property(
      fc.constantFrom<'dying-opponent' | 'other-living' | 'controlled' | 'none'>('dying-opponent', 'other-living', 'controlled', 'none'),
      fc.boolean(),
      fc.integer({ min: 0, max: 100_000 }),
      (focusMode, withHeir, rotation) => {
        const state = structuredClone(base);
        const staged = makeCombatState(state);
        const others = state.characters
          .filter((character) => character.status === 'living'
            && ![staged.allyId, staged.opponentId, staged.extraOpponentId].includes(String(character.characterId)))
          .map((character) => String(character.characterId))
          .sort(compareStableIds);
        const rotate = (index: number): string => others[(index + rotation) % others.length]!;
        if (withHeir) {
          const childId = rotate(0) === staged.heirCandidateId ? rotate(1) : rotate(0);
          state.parentage = [
            ...state.parentage.filter((record) => String(record.childId) !== childId),
            parentageRecord(childId, [], [staged.opponentId]),
          ];
        }
        state.focusCharacterId = focusMode === 'dying-opponent'
          ? asActorId(staged.opponentId)
          : focusMode === 'controlled'
            ? asActorId(staged.allyId)
            : focusMode === 'other-living'
              ? asActorId(rotate(2))
              : null;
        const focusBefore = state.focusCharacterId === null ? null : String(state.focusCharacterId);
        const expectedFocusHeir = focusMode === 'dying-opponent'
          ? oracleHeir(state, staged.opponentId, new Set([staged.opponentId]))
          : null;
        if (focusMode === 'dying-opponent') {
          if (withHeir) expect(expectedFocusHeir).not.toBeNull();
          else expect(expectedFocusHeir).toBeNull();
        }
        assertValid(state);
        const tracker = new M5RunArchiveTracker(state);
        const outcome = executeM5Command(state, {
          commandId: `cmd-succession-combat-${rotation}-${focusMode}-${String(withHeir)}`,
          actorId: staged.allyId,
          expectedRevision: state.revision,
          kind: 'start_combat',
          payload: combatPayload(staged.allyId, staged.opponentId, staged.extraOpponentId),
        }, tracker.currentArchive(state));
        expect(outcome.result.status).toBe('applied');
        if (outcome.result.status !== 'applied') return;
        assertValid(outcome.state);
        const events = looseEvents(outcome.result.events as unknown as M5ArchiveEvent[]);
        const filtered = relevantEvents(outcome.result.events as unknown as M5ArchiveEvent[]);
        const deathIndex = events.findIndex((event) => event.type === 'character_died'
          && event.payload?.characterId === staged.opponentId);
        expect(deathIndex).toBeGreaterThanOrEqual(0);
        expect(filtered.filter((event) => event.type === 'controlled_character_changed')).toHaveLength(0);
        const focusEvents = filtered.filter((event) => event.type === 'legacy_focus_changed');
        if (focusBefore === staged.opponentId) {
          expect(focusEvents).toHaveLength(1);
          const focusEvent = focusEvents[0]!;
          expect(focusEvent.payload).toEqual({
            previousId: staged.opponentId,
            currentId: expectedFocusHeir,
            reason: expectedFocusHeir === null ? 'no_eligible_heir' : 'succession',
          });
          const focusIndex = events.findIndex((event) => event.type === 'legacy_focus_changed');
          expect(focusIndex).toBeGreaterThan(deathIndex);
          expect(outcome.state.focusCharacterId === null ? null : String(outcome.state.focusCharacterId)).toBe(expectedFocusHeir);
          if (expectedFocusHeir === null) coverage.focusedDeathNoHeir += 1;
          else coverage.focusedDeathWithHeir += 1;
        } else {
          expect(focusEvents).toHaveLength(0);
          expect(outcome.state.focusCharacterId === null ? null : String(outcome.state.focusCharacterId)).toBe(focusBefore);
          coverage.nonFocusedDeath += 1;
        }
      },
    ), { seed: 20261218, numRuns: 24 });

    expect(coverage.focusedDeathWithHeir).toBeGreaterThan(0);
    expect(coverage.focusedDeathNoHeir).toBeGreaterThan(0);
    expect(coverage.nonFocusedDeath).toBeGreaterThan(0);
  }, 120_000);
});
