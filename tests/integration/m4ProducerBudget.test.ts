import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createM4World } from '../../src/persistence/m4Migration';
import { openM4SaveStore } from '../../src/persistence/m4Store';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { M4_EVENT_BUDGET_CLASSES, m4ArchiveEventSchema, type M4ArchiveEvent } from '../../src/simulation/core/m4Types';
import { compareStableIds } from '../../src/simulation/core/ids';
import { commandIdSchema } from '../../src/simulation/core/types';
import { M4EngineService } from '../../src/workers/m4EngineService';

afterEach(() => vi.unstubAllGlobals());

function budgetClassOf(event: M4ArchiveEvent): string {
  if (!('budgetClass' in event)) throw new Error(`Unbudgeted event in M4 producer month: ${event.type}`);
  return event.budgetClass;
}

describe('M4 real producer budget experiment', () => {
  it('measures real producers from a schema-validated staged 3v3 setup', async () => {
    const runCount = Number(process.env.M4_PRODUCER_BUDGET_RUNS ?? 50);
    expect(Number.isSafeInteger(runCount) && runCount > 0).toBe(true);
    const indexedDB = new IDBFactory();
    vi.stubGlobal('indexedDB', indexedDB);
    const registry = createM4Registry();
    const samples: unknown[] = [];
    let totalCaptures = 0;
    let totalInjuryRecoveries = 0;
    let totalEscapeResults = 0;
    const maxima = {
      combatMonthEvents: 0,
      followingMonthEvents: 0,
      combatMonthClassTotals: Object.fromEntries(M4_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0])) as Record<string, number>,
      followingMonthClassTotals: Object.fromEntries(M4_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0])) as Record<string, number>,
    };
    for (let run = 0; run < runCount; run += 1) {
      const seed = `m4-real-producer-budget-6ec98d9-${run}`;
      const store = openM4SaveStore({ indexedDB, dbName: `m4-real-producer-budget-${run}` });
      const service = new M4EngineService({ store, registry });
      try {
      const state = createM4World({ seed, registry });
      await store.save(state, state.events, registry, { expectedPreviousRevision: null });
      await service.load(state.worldId);

      const firstMonth = await service.advance('none');
      expect(firstMonth.result.status).toBe('applied');
      if (firstMonth.result.status !== 'applied') throw new Error('M4 advance producer rejected the setup');
      const controlledId = firstMonth.state.politics.controlledCharacterId!;
      const living = firstMonth.state.characters.filter((character) => character.status === 'living');
      const allies = [
        controlledId,
        ...living.map(({ characterId }) => characterId).filter((id) => id !== controlledId).slice(0, 2),
      ].sort(compareStableIds);
      const opponents = living.map(({ characterId }) => characterId)
        .filter((id) => !allies.includes(id)).slice(0, 3).sort(compareStableIds);
      expect(allies).toHaveLength(3);
      expect(opponents).toHaveLength(3);
      // Fixture-only co-location; all counted events below come from the real service producers.
      for (const character of firstMonth.state.characters) {
        if (allies.includes(character.characterId) || opponents.includes(character.characterId)) {
          character.locationId = 'shinobi-m1:location-hidden-leaf';
          character.activeActivityId = null;
        }
      }
      firstMonth.state.activities = firstMonth.state.activities.filter((activity) =>
        ![...allies, ...opponents].includes(activity.actorId));
      const archived = await store.readArchivedEvents(state.worldId, registry);
      await store.save(firstMonth.state, archived, registry, { expectedPreviousRevision: firstMonth.state.revision });
      await service.load(state.worldId);

      const combat = await service.execute({
        commandId: commandIdSchema.parse(`m4-producer-budget-combat-${run}`),
        actorId: controlledId,
        expectedRevision: firstMonth.state.revision,
        kind: 'start_combat',
        payload: {
          arenaId: 'shinobi-m4:arena-p1',
          mode: 'hostile',
          objective: { kind: 'defeat' },
          allyIds: allies,
          opponentIds: opponents,
          ordersByCharacterId: Object.fromEntries(allies.map((characterId) => [characterId, [
            { condition: { kind: 'always' }, actionId: 'restrain', techniqueId: null },
            { condition: { kind: 'always' }, actionId: 'strike', techniqueId: 'shinobi-m4:technique-basic-strike' },
            { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
          ]])),
          interruptionPolicy: 'none',
        },
      });
      expect(combat.status, JSON.stringify(combat)).toBe('applied');
      if (combat.status !== 'applied') throw new Error(`M4 combat producer rejected: ${combat.status}`);

      const afterCombat = await service.load(state.worldId);
      const combatEvents = afterCombat.events.filter((event) => event.monthIndex === afterCombat.clock.monthIndex)
        .map((event) => m4ArchiveEventSchema.parse(event));
      const capturedIds = afterCombat.events.filter((event) => event.type === 'combat_capture_created')
        .map((event) => event.payload.captiveCharacterId);
      expect(combatEvents.some((event) => event.type === 'combat_injury_applied')).toBe(true);

      const nextMonth = await service.advance('none');
      expect(nextMonth.result.status).toBe('applied');
      if (nextMonth.result.status !== 'applied') throw new Error('M4 monthly producer rejected the setup');
      const reopened = await service.load(state.worldId);
      const monthEvents = reopened.events.filter((event) => event.monthIndex === reopened.clock.monthIndex)
        .map((event) => m4ArchiveEventSchema.parse(event));
      expect(reopened.currentMonthEventCount).toBe(monthEvents.length);

      const classTotals = Object.fromEntries([...new Set(monthEvents.map(budgetClassOf))]
        .sort(compareStableIds)
        .map((budgetClass) => [budgetClass, monthEvents.filter((event) => budgetClassOf(event) === budgetClass).length]));
      const combatMonthClassTotals = Object.fromEntries([...new Set(combatEvents.map(budgetClassOf))]
        .sort(compareStableIds)
        .map((budgetClass) => [budgetClass, combatEvents.filter((event) => budgetClassOf(event) === budgetClass).length]));
      const typeTotals = Object.fromEntries([...new Set(monthEvents.map((event) => event.type))]
        .sort(compareStableIds)
        .map((type) => [type, monthEvents.filter((event) => event.type === type).length]));
      samples.push({
        seed: state.seed,
        combatMonth: afterCombat.clock.monthIndex,
        combatEvents: combatEvents.length,
        combatMonthClassTotals,
        combatTypes: Object.fromEntries([...new Set(combatEvents.map((event) => event.type))]
          .sort(compareStableIds).map((type) => [type, combatEvents.filter((event) => event.type === type).length])),
        capturedCharactersBeforeAdvance: capturedIds.length,
        measuredMonth: reopened.clock.monthIndex,
        monthEvents: monthEvents.length,
        classTotals,
        typeTotals,
        currentMonthEventCount: reopened.currentMonthEventCount,
        archiveValidatedByServiceLoad: true,
      });
      maxima.combatMonthEvents = Math.max(maxima.combatMonthEvents, combatEvents.length);
      maxima.followingMonthEvents = Math.max(maxima.followingMonthEvents, monthEvents.length);
      totalCaptures += capturedIds.length;
      totalInjuryRecoveries += typeTotals.injury_recovered ?? 0;
      totalEscapeResults += (typeTotals.captive_escape_succeeded ?? 0) + (typeTotals.captive_escape_failed ?? 0);
      for (const budgetClass of M4_EVENT_BUDGET_CLASSES) {
        maxima.combatMonthClassTotals[budgetClass] = Math.max(
          maxima.combatMonthClassTotals[budgetClass]!, combatMonthClassTotals[budgetClass] ?? 0,
        );
        maxima.followingMonthClassTotals[budgetClass] = Math.max(
          maxima.followingMonthClassTotals[budgetClass]!, classTotals[budgetClass] ?? 0,
        );
      }
      expect(typeTotals.month_advanced).toBe(1);
      } finally {
        service.close();
      }
    }
    console.info('M4_REAL_PRODUCER_BUDGET_SUMMARY', JSON.stringify({
      runs: samples.length,
      seedPrefix: 'm4-real-producer-budget-6ec98d9-',
      totalCaptures,
      totalInjuryRecoveries,
      totalEscapeResults,
      maxima,
    }));
    expect(samples).toHaveLength(runCount);
    expect(totalCaptures).toBeGreaterThan(0);
    expect(totalInjuryRecoveries).toBeGreaterThan(0);
    expect(totalEscapeResults).toBeGreaterThan(0);
  }, Math.max(180_000, Number(process.env.M4_PRODUCER_BUDGET_RUNS ?? 50) * 3_000));
});
