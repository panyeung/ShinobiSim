import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import type { M9AdvanceCommand } from '../../src/workers/m9Protocol';
import { M9EngineService } from '../../src/workers/m9EngineService';
import {
  UiReadQueryError,
  projectChronicle,
  projectDashboard,
  projectPeople,
  projectPerson,
  type UiReadSource,
} from '../../src/workers/uiReadQueries';
import { openM9SaveStore } from '../../src/persistence/m9Store';
import type { M9ArchiveEvent, M9WorldState } from '../../src/simulation/core/m9Types';

const NOW = () => 1_000;

function advanceCommand(
  actorId: string,
  expectedRevision: number,
  commandId: string,
  months = 1,
): M9AdvanceCommand {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  } as M9AdvanceCommand;
}

async function loadSource(seed = 'm10-ui-read-test', advanceMonths = 1): Promise<UiReadSource> {
  const factory = new IDBFactory();
  const store = openM9SaveStore({ indexedDB: factory, now: NOW });
  const service = new M9EngineService({ store, now: NOW });
  const created = await service.create(seed) as M9WorldState;
  const actor = created.politics.controlledCharacterId!;
  if (advanceMonths > 0) {
    const advanced = await service.advance(
      advanceCommand(actor, created.revision, `cmd-ui-read-${seed}`, advanceMonths),
    ) as { status: string; revision?: number };
    expect(advanced.status).toBe('applied');
  }
  const result = await service.readPresentationSource();
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') throw new Error('expected ok presentation source');
  return {
    scope: result.scope,
    revision: result.revision,
    state: result.state,
    history: result.history,
  };
}

describe('uiReadQueries: pure projections of the M9 presentation source', () => {
  it('projects the dashboard from the authoritative source with bounded recent events and archive gap', { timeout: 120_000 }, async () => {
    const source = await loadSource();
    const dashboard = projectDashboard(source);
    expect(dashboard.scope).toEqual(source.scope);
    expect(dashboard.revision).toBe(source.revision);
    expect(dashboard.month).toBe(1);
    expect(dashboard.controlledCharacterId).toBe(source.state.politics.controlledCharacterId);
    expect(dashboard.controlledCharacter).not.toBeNull();
    expect(dashboard.controlledCharacter!.characterId).toBe(dashboard.controlledCharacterId);
    expect(dashboard.controlledCharacter!.locationName.length).toBeGreaterThan(0);
    expect(dashboard.population.totalCharacters).toBe(source.state.characters.length);
    expect(dashboard.population.livingCharacters).toBe(
      source.state.characters.filter((character) => character.status === 'living').length,
    );
    expect(dashboard.population.settlementPopulation).toBe(
      source.state.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0),
    );
    expect(dashboard.archiveGap).toEqual({
      archiveFloor: source.state.archiveFloorSequence,
      legacyUnavailable: source.state.legacyEventsUnavailable,
      complete: source.state.legacyEventsUnavailable === 0,
    });
    // Recent events: at most 50, newest-first, stable by sequence.
    expect(dashboard.recentEvents.length).toBe(50);
    const sequences = dashboard.recentEvents.map((event) => event.sequence);
    expect(sequences).toEqual([...sequences].sort((left, right) => right - left));
    expect(new Set(sequences).size).toBe(sequences.length);
    expect(sequences[0]).toBe(Math.max(...source.history.map((event) => event.sequence)));
    for (const event of dashboard.recentEvents) {
      expect(event.title.length).toBeGreaterThan(0);
      expect(event.title).not.toContain('_');
      expect(event.title).not.toMatch(/shinobi-m/);
    }
  });

  it('projects people pages with stable sorting, search, aliveOnly and page boundaries 0/1/49/50/51', { timeout: 120_000 }, async () => {
    const source = await loadSource();
    const all = projectPeople(source, { page: 0, pageSize: 50 });
    const total = source.state.characters.length;
    expect(total).toBeGreaterThan(50);
    expect(all.total).toBe(total);
    expect(all.page).toBe(0);
    expect(all.pageSize).toBe(50);
    expect(all.items).toHaveLength(50);
    expect(all.hasNext).toBe(true);

    const second = projectPeople(source, { page: 1, pageSize: 50 });
    expect(second.items).toHaveLength(total - 50);
    expect(second.hasNext).toBe(false);
    const ids = [...all.items, ...second.items].map((item) => item.characterId);
    expect(new Set(ids).size).toBe(total);

    // Boundary page sizes: 49 vs 50 accepted; 0, 51 and negative/float rejected.
    expect(projectPeople(source, { page: 0, pageSize: 49 }).items).toHaveLength(49);
    expect(projectPeople(source, { page: 0, pageSize: 1 }).items).toHaveLength(1);
    for (const bad of [
      { page: -1, pageSize: 50 },
      { page: 1.5, pageSize: 50 },
      { page: 0, pageSize: 0 },
      { page: 0, pageSize: 51 },
      { page: 0, pageSize: 2.5 },
    ]) {
      expect(() => projectPeople(source, bad)).toThrow(UiReadQueryError);
    }

    // Stable sorting independent of state array order.
    const reversed = structuredClone(source.state);
    reversed.characters.reverse();
    const reversedPage = projectPeople({ ...source, state: reversed }, { page: 0, pageSize: 50 });
    expect(reversedPage.items.map((item) => item.characterId)).toEqual(
      all.items.map((item) => item.characterId),
    );

    // Search filters by user-visible name/location/profession, never raw ids.
    const named = all.items[0]!;
    const needle = named.name.slice(0, 1);
    const searched = projectPeople(source, { page: 0, pageSize: 50, search: needle });
    expect(searched.total).toBeGreaterThan(0);
    expect(searched.items.every((item) => item.name.includes(needle)
      || item.locationName.includes(needle)
      || (item.professionLabel ?? '').includes(needle))).toBe(true);
    expect(searched.total).toBeLessThanOrEqual(total);

    // Empty result is a valid page, not an error.
    const empty = projectPeople(source, { page: 0, pageSize: 50, search: '不存在的姓名-zzz' });
    expect(empty).toMatchObject({ total: 0, hasNext: false, items: [], page: 0, pageSize: 50 });

    // aliveOnly hides the dead.
    const deadState = structuredClone(source.state);
    const deadId = deadState.characters[0]!.characterId;
    const dead = deadState.characters.find((character) => character.characterId === deadId)!;
    dead.status = 'deceased';
    dead.deathMonthIndex = 1;
    dead.deathCause = 'combat';
    dead.goalIds = [];
    dead.activeActivityId = null;
    const deadHealth = deadState.healthByCharacterId[deadId]!;
    deadHealth.vitality = 0;
    deadHealth.energy = 0;
    deadHealth.injuries = [];
    deadHealth.captivity = null;
    const deadSource = { ...source, state: deadState };
    expect(projectPeople(deadSource, { page: 0, pageSize: 50, aliveOnly: true }).total).toBe(total - 1);
    expect(
      projectPeople(deadSource, { page: 0, pageSize: 50, aliveOnly: true }).items
        .some((item) => item.characterId === deadId),
    ).toBe(false);
    expect(projectPeople(deadSource, { page: 0, pageSize: 50 }).total).toBe(total);
  });

  it('projects person detail by characterId, missing as null, explicit death, developer-only fields', { timeout: 120_000 }, async () => {
    const source = await loadSource();
    const character = source.state.characters[0]!;
    const detail = projectPerson(source, character.characterId, { developer: false });
    expect(detail).not.toBeNull();
    expect(detail).toMatchObject({
      scope: source.scope,
      revision: source.revision,
      characterId: character.characterId,
      ageMonths: character.ageMonths,
      lifeStatus: 'living',
      deathMonth: null,
      deathCause: null,
      developer: null,
    });
    expect(detail!.name.length).toBeGreaterThan(0);
    expect(detail!.locationName.length).toBeGreaterThan(0);
    expect(detail!.health).toMatchObject({
      vitality: source.state.healthByCharacterId[character.characterId]!.vitality,
      energy: source.state.healthByCharacterId[character.characterId]!.energy,
      injuryCount: source.state.healthByCharacterId[character.characterId]!.injuries.length,
      captive: false,
    });

    // Missing character returns null (not an error).
    expect(projectPerson(source, 'character_missing', { developer: false })).toBeNull();

    // Developer DTO carries goals/genes/utility; ordinary DTO must not.
    const devDetail = projectPerson(source, character.characterId, { developer: true });
    expect(devDetail!.developer).not.toBeNull();
    expect(devDetail!.developer!.goalIds).toEqual([...character.goalIds]);
    expect(devDetail!.developer!.genes).toEqual(character.heritableTraits);
    expect(devDetail!.developer!.attributes).toEqual(character.attributes);
    expect(devDetail!.developer!.aptitudeBP).toBe(character.aptitudeBP);
    expect(devDetail!.developer!.utility.every((entry) => entry.kind === 'goal' || entry.kind === 'action')).toBe(true);
    expect(devDetail!.developer!.skills).toMatchObject({});
    expect(Object.keys(devDetail!.developer!.skills).sort()).toEqual(Object.keys(character.skills).sort());
    expect('developer' in detail!).toBe(true);
    expect(detail!.developer).toBeNull();
    expect('goalIds' in detail!).toBe(false);

    // Deceased character: explicit life status and death facts; still only developer gets utility data.
    const deadState = structuredClone(source.state);
    const target = deadState.characters[0]!;
    target.status = 'deceased';
    target.deathMonthIndex = 1;
    target.deathCause = 'age';
    target.goalIds = [];
    target.activeActivityId = null;
    const health = deadState.healthByCharacterId[target.characterId]!;
    health.vitality = 0;
    health.energy = 0;
    health.injuries = [];
    health.captivity = null;
    const deadSource = { ...source, state: deadState };
    const dead = projectPerson(deadSource, target.characterId, { developer: false });
    expect(dead).toMatchObject({
      characterId: target.characterId,
      lifeStatus: 'deceased',
      deathMonth: 1,
      deathCause: 'age',
      developer: null,
    });
    expect(dead!.health).toEqual({ vitality: 0, energy: 0, injuryCount: 0, captive: false });
    expect(projectPerson(deadSource, target.characterId, { developer: true })!.developer!.goalIds).toEqual([]);
  });

  it('projects the chronicle from the complete history archive (not the rolling state.events window) with filters and paging', { timeout: 120_000 }, async () => {
    const source = await loadSource();
    // Simulate a rolling-window state: state.events has only the last two events,
    // while the archive history keeps every event.
    const windowedState = structuredClone(source.state);
    windowedState.events = structuredClone(windowedState.events.slice(-2));
    const windowedSource: UiReadSource = { ...source, state: windowedState };
    expect(windowedState.events.length).toBe(2);
    expect(source.history.length).toBeGreaterThan(2);

    const page = projectChronicle(windowedSource, { page: 0, pageSize: 50 });
    expect(page.scope).toEqual(source.scope);
    expect(page.revision).toBe(source.revision);
    expect(page.total).toBe(source.history.length);
    expect(page.items).toHaveLength(50);
    expect(page.hasNext).toBe(true);
    expect(page.archiveFloor).toBe(source.state.archiveFloorSequence);
    expect(page.legacyUnavailable).toBe(source.state.legacyEventsUnavailable);
    expect(page.monthFrom).toBeNull();
    expect(page.monthTo).toBeNull();
    expect(page.characterId).toBeNull();
    expect(page.type).toBeNull();

    // Paging covers every archived event exactly once.
    const collected: string[] = [];
    let pageIndex = 0;
    for (;;) {
      const current = projectChronicle(windowedSource, { page: pageIndex, pageSize: 50 });
      collected.push(...current.items.map((item) => item.eventId));
      if (!current.hasNext) break;
      pageIndex += 1;
      expect(pageIndex).toBeLessThan(10);
    }
    expect(collected).toHaveLength(source.history.length);
    expect(new Set(collected).size).toBe(source.history.length);
    const sortedSequences = collected.map((id) => source.history.find((event) => event.id === id)!.sequence);
    expect(sortedSequences).toEqual([...sortedSequences].sort((left, right) => left - right));

    // Boundary page sizes.
    expect(projectChronicle(source, { page: 0, pageSize: 49 }).items).toHaveLength(49);
    expect(projectChronicle(source, { page: 0, pageSize: 1 }).items).toHaveLength(1);
    for (const bad of [
      { page: -1, pageSize: 50 },
      { page: 0, pageSize: 0 },
      { page: 0, pageSize: 51 },
      { page: 0, pageSize: 50, monthFrom: 2, monthTo: 1 },
      { page: 0, pageSize: 50, monthFrom: -1 },
      { page: 0, pageSize: 50, type: '' },
      { page: 0, pageSize: 50, characterId: '' },
    ]) {
      expect(() => projectChronicle(source, bad)).toThrow(UiReadQueryError);
    }

    // Month filters are inclusive and echoed.
    const monthOne = projectChronicle(source, { page: 0, pageSize: 50, monthFrom: 1, monthTo: 1 });
    expect(monthOne.monthFrom).toBe(1);
    expect(monthOne.monthTo).toBe(1);
    expect(monthOne.total).toBe(source.history.filter((event) => event.monthIndex === 1).length);
    expect(monthOne.items.every((item) => item.month === 1)).toBe(true);

    // Type filter.
    const typed = projectChronicle(source, { page: 0, pageSize: 50, type: 'month_advanced' });
    expect(typed.type).toBe('month_advanced');
    expect(typed.total).toBe(source.history.filter((event) => event.type === 'month_advanced').length);
    expect(typed.total).toBeGreaterThan(0);
    expect(typed.items.every((item) => item.type === 'month_advanced')).toBe(true);

    // Character filter matches participant character refs only.
    const controlledId = source.state.politics.controlledCharacterId!;
    const byCharacter = projectChronicle(source, { page: 0, pageSize: 50, characterId: controlledId });
    expect(byCharacter.characterId).toBe(controlledId);
    expect(byCharacter.total).toBeGreaterThan(0);
    for (const item of byCharacter.items) {
      expect(item.characterIds).toContain(controlledId);
    }
    const expected = source.history.filter((event) => {
      const participants = (event as { readonly participants?: readonly unknown[] }).participants;
      if (!Array.isArray(participants)) return false;
      return participants.some((participant) => typeof participant === 'object' && participant !== null
        && 'kind' in participant && (participant as { kind?: unknown }).kind === 'character'
        && 'id' in participant && (participant as { id?: unknown }).id === controlledId);
    }).length;
    expect(byCharacter.total).toBe(expected);

    // Empty filter result is valid, not an error.
    const empty = projectChronicle(source, { page: 0, pageSize: 50, type: 'no_such_event_type' });
    expect(empty).toMatchObject({ total: 0, hasNext: false, items: [] });

    // Stable ordering is independent of history array order.
    const shuffled: M9ArchiveEvent[] = [...source.history].reverse();
    const shuffledPage = projectChronicle({ ...source, history: shuffled }, { page: 0, pageSize: 50 });
    expect(shuffledPage.items.map((item) => item.eventId)).toEqual(page.items.map((item) => item.eventId));

    // Legacy unavailable gap is reported explicitly rather than fabricating a prefix.
    const gapState = structuredClone(source.state);
    gapState.legacyEventsUnavailable = Math.max(0, gapState.archiveFloorSequence - 1);
    const gap = projectChronicle({ ...source, state: gapState }, { page: 0, pageSize: 50 });
    expect(gap.legacyUnavailable).toBe(gapState.legacyEventsUnavailable);
    expect(gap.total).toBe(source.history.length);
  });

  it('never mutates the source state or history arrays', { timeout: 120_000 }, async () => {
    const source = await loadSource();
    const stateBefore = JSON.stringify(source.state);
    const historyBefore = JSON.stringify(source.history);
    const dashboard = projectDashboard(source);
    projectPeople(source, { page: 0, pageSize: 20, aliveOnly: false });
    projectPerson(source, source.state.characters[0]!.characterId, { developer: true });
    projectChronicle(source, { page: 0, pageSize: 20 });
    expect(JSON.stringify(source.state)).toBe(stateBefore);
    expect(JSON.stringify(source.history)).toBe(historyBefore);
    expect(source.state.characters.length).toBeGreaterThan(0);
    expect(dashboard.recentEvents.length).toBeLessThanOrEqual(50);
  });
});
