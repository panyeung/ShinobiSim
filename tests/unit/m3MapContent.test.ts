import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { createM1Registry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { findRoute } from '../../src/simulation/travel/pathfinding';

describe('approved M3 map content', () => {
  it('preserves the M2 graph and places six settlements in the selected provinces', () => {
    const m2 = createM1Registry().m1Content()!;
    const m3Registry = createM3MapRegistry();
    const m3 = m3Registry.m1Content()!;
    const map = m3Registry.m3Map();

    expect(m3Registry.manifest().hash).not.toBe(createM1Registry().manifest().hash);
    expect(m3.locations.filter(({ locationId }) => !locationId.startsWith('shinobi-m3:'))).toEqual(m2.locations);
    expect(m3.routeEdges.filter(({ edgeId }) => !edgeId.startsWith('shinobi-m3:'))).toEqual(m2.routeEdges);
    expect(m3.goalTemplates).toEqual(m2.goalTemplates);
    expect(m3.characterTemplates.filter(({ templateId }) => !templateId.startsWith('shinobi-m3:')))
      .toEqual(m2.characterTemplates);
    expect(Object.isFrozen(map.provinceIds)).toBe(true);
    expect(() => (map.provinceIds as string[]).push('shinobi-m3:province-forged')).toThrow();
    expect(createM3MapRegistry().m3Map().provinceIds).toHaveLength(8);
    expect(m3.locations.map(({ locationId }) => locationId)).toHaveLength(8);
    expect(m3.routeEdges).toHaveLength(18);
    const holderTemplates = m3.characterTemplates.filter(({ templateId }) => templateId.startsWith('shinobi-m3:character-holder-'));
    expect(holderTemplates).toHaveLength(6);
    for (const edge of m2.routeEdges) expect(m3.routeEdges).toContainEqual(edge);
    for (const edge of [
      { edgeId: 'shinobi-m3:route-p1-to-p4', fromLocationId: 'shinobi-m1:location-hidden-leaf', toLocationId: 'shinobi-m3:province-p4', durationMonths: 4 },
      { edgeId: 'shinobi-m3:route-p4-to-p1', fromLocationId: 'shinobi-m3:province-p4', toLocationId: 'shinobi-m1:location-hidden-leaf', durationMonths: 4 },
      { edgeId: 'shinobi-m3:route-p4-to-p5', fromLocationId: 'shinobi-m3:province-p4', toLocationId: 'shinobi-m3:province-p5', durationMonths: 1 },
      { edgeId: 'shinobi-m3:route-p5-to-p4', fromLocationId: 'shinobi-m3:province-p5', toLocationId: 'shinobi-m3:province-p4', durationMonths: 1 },
      { edgeId: 'shinobi-m3:route-p5-to-p6', fromLocationId: 'shinobi-m3:province-p5', toLocationId: 'shinobi-m3:province-p6', durationMonths: 1 },
      { edgeId: 'shinobi-m3:route-p6-to-p5', fromLocationId: 'shinobi-m3:province-p6', toLocationId: 'shinobi-m3:province-p5', durationMonths: 1 },
      { edgeId: 'shinobi-m3:route-p6-to-p7', fromLocationId: 'shinobi-m3:province-p6', toLocationId: 'shinobi-m3:province-p7', durationMonths: 1 },
      { edgeId: 'shinobi-m3:route-p7-to-p6', fromLocationId: 'shinobi-m3:province-p7', toLocationId: 'shinobi-m3:province-p6', durationMonths: 1 },
      { edgeId: 'shinobi-m3:route-p7-to-p8', fromLocationId: 'shinobi-m3:province-p7', toLocationId: 'shinobi-m3:province-p8', durationMonths: 1 },
      { edgeId: 'shinobi-m3:route-p8-to-p7', fromLocationId: 'shinobi-m3:province-p8', toLocationId: 'shinobi-m3:province-p7', durationMonths: 1 },
      { edgeId: 'shinobi-m3:route-p8-to-p3', fromLocationId: 'shinobi-m3:province-p8', toLocationId: 'shinobi-m1:location-training-ground', durationMonths: 4 },
      { edgeId: 'shinobi-m3:route-p3-to-p8', fromLocationId: 'shinobi-m1:location-training-ground', toLocationId: 'shinobi-m3:province-p8', durationMonths: 4 },
    ]) expect(m3.routeEdges).toContainEqual(edge);
    expect(map.settlements.map(({ provinceId }) => provinceId)).toEqual(map.provinceIds.slice(0, 6));
    expect(map.settlements.map(({ settlementId }) => settlementId)).toEqual(
      Array.from({ length: 6 }, (_, index) => `shinobi-m3:settlement-s${index + 1}`),
    );
    expect(map.settlements.map(({ initialPopulation }) => initialPopulation)).toEqual([1_000, 1_000, 1_000, 1_000, 1_000, 1_000]);
    expect(map.clans).toEqual([
      { clanId: 'shinobi-m3:clan-s1-s3', initialMemberTemplateIds: ['shinobi-m3:character-holder-s1', 'shinobi-m3:character-holder-s2', 'shinobi-m3:character-holder-s3'] },
      { clanId: 'shinobi-m3:clan-s4-s6', initialMemberTemplateIds: ['shinobi-m3:character-holder-s4', 'shinobi-m3:character-holder-s5', 'shinobi-m3:character-holder-s6'] },
    ]);
    expect(map.offices).toEqual(Array.from({ length: 6 }, (_, index) => ({
      officeId: `shinobi-m3:office-authority-s${index + 1}`,
      settlementId: `shinobi-m3:settlement-s${index + 1}`,
      clanId: `shinobi-m3:clan-${index < 3 ? 's1-s3' : 's4-s6'}`,
      initialHolderTemplateId: `shinobi-m3:character-holder-s${index + 1}`,
      controlsNewWorld: index === 0,
      permissions: [
        `account.spend:shinobi-m3:settlement-s${index + 1}`,
        `contract.issue:shinobi-m3:settlement-s${index + 1}`,
      ],
    })));
    fc.assert(fc.property(fc.integer({ min: 0, max: 5 }), (index) => {
      const office = map.offices[index]!;
      const clan = map.clans.find(({ clanId }) => clanId === office.clanId)!;
      const character = holderTemplates.find(({ templateId }) => templateId === office.initialHolderTemplateId)!;
      expect(clan.initialMemberTemplateIds).toContain(office.initialHolderTemplateId);
      expect(character.displayNameKey).toBe(`character.holder.s${index + 1}`);
      expect(character.initialLocationIds).toEqual([`shinobi-${index < 3 ? 'm1:location' : 'm3:province'}-${['hidden-leaf', 'river-crossing', 'training-ground', 'p4', 'p5', 'p6'][index]}`]);
      expect(character.birthMonthOffset).toBe([-264, -312, -288, -264, -312, -288][index]);
      expect(character.goalTemplateIds).toEqual([
        'shinobi-m1:goal-train-ninjutsu',
        'shinobi-m1:goal-train-taijutsu',
        'shinobi-m1:goal-train-genjutsu',
      ]);
      expect(character.goalTemplateIds.every((id) => !id.includes('travel'))).toBe(true);
      expect(character.attributeRanges).toEqual({ strength: [3500, 8500], agility: [3500, 8500], focus: [3500, 8500] });
      expect(character.aptitudeRangeBP).toEqual([8500, 11500]);
      expect(office.controlsNewWorld).toBe(index === 0);
      expect(office.permissions).toEqual([
        `account.spend:${office.settlementId}`,
        `contract.issue:${office.settlementId}`,
      ]);
    }), { seed: 20261202, numRuns: 48 });
    expect(map.settlements.map(({ economy }) => economy)).toEqual([
      [
        { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 14, consumptionPerMonth: 7, initialBalance: 42 },
        { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 1, consumptionPerMonth: 2, initialBalance: 6 },
        { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
      ],
      [
        { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 8, consumptionPerMonth: 8, initialBalance: 48 },
        { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 6, consumptionPerMonth: 5, initialBalance: 15 },
        { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
      ],
      [
        { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 15, consumptionPerMonth: 11, initialBalance: 66 },
        { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 2, consumptionPerMonth: 4, initialBalance: 12 },
        { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
      ],
      [
        { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 5, consumptionPerMonth: 5, initialBalance: 30 },
        { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 9, consumptionPerMonth: 6, initialBalance: 18 },
        { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
      ],
      [
        { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 9, consumptionPerMonth: 8, initialBalance: 48 },
        { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 4, consumptionPerMonth: 4, initialBalance: 12 },
        { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
      ],
      [
        { resourceId: 'shinobi-m3:resource-food', productionPerMonth: 3, consumptionPerMonth: 6, initialBalance: 18 },
        { resourceId: 'shinobi-m3:resource-materials', productionPerMonth: 5, consumptionPerMonth: 5, initialBalance: 15 },
        { resourceId: 'shinobi-m3:resource-currency', productionPerMonth: 0, consumptionPerMonth: 0, initialBalance: 24 },
      ],
    ]);
    expect(map.settlements.flatMap(({ economy }) => economy)
      .filter(({ resourceId }) => resourceId === 'shinobi-m3:resource-currency')
      .reduce((total, account) => total + account.initialBalance, 0)).toBe(144);
    expect(map.settlements.flatMap(({ economy }) => economy)
      .filter(({ resourceId }) => resourceId === 'shinobi-m3:resource-currency')
      .every(({ productionPerMonth, consumptionPerMonth }) => productionPerMonth === 0 && consumptionPerMonth === 0)).toBe(true);
    fc.assert(fc.property(fc.integer({ min: 0, max: 5 }), (index) => {
      const settlement = map.settlements[index]!;
      expect(settlement.economy.map(({ resourceId }) => resourceId)).toEqual([
        'shinobi-m3:resource-food', 'shinobi-m3:resource-materials', 'shinobi-m3:resource-currency',
      ]);
      for (const resource of settlement.economy) {
        expect(resource.productionPerMonth).toBeGreaterThanOrEqual(0);
        expect(resource.consumptionPerMonth).toBeGreaterThanOrEqual(0);
        expect(resource.initialBalance).toBeGreaterThanOrEqual(0);
        expect(resource.productionPerMonth).toBeLessThanOrEqual(1_000_000_000);
        expect(resource.consumptionPerMonth).toBeLessThanOrEqual(1_000_000_000);
        expect(resource.initialBalance).toBeLessThanOrEqual(1_000_000_000);
      }
    }), { seed: 20261202, numRuns: 48 });
  });

  it('keeps every province mutually reachable within the approved seven-month diameter', () => {
    const registry = createM3MapRegistry();
    const { provinceIds } = registry.m3Map();
    const edges = registry.m1Content()!.routeEdges;
    fc.assert(fc.property(
      fc.integer({ min: 0, max: provinceIds.length - 1 }),
      fc.integer({ min: 0, max: provinceIds.length - 1 }),
      (fromIndex, toIndex) => {
        const route = findRoute(edges, provinceIds[fromIndex]!, provinceIds[toIndex]!);
        if (fromIndex === toIndex) {
          expect(route.status).toBe('already_at_target');
        } else {
          expect(route.status).toBe('found');
          if (route.status === 'found') expect(route.durationMonths).toBeLessThanOrEqual(7);
        }
      },
    ), { seed: 20261216, numRuns: 128 });
    const shortestDurations: number[] = [];
    for (const from of provinceIds) {
      for (const to of provinceIds) {
        const route = findRoute(edges, from, to);
        if (from === to) {
          expect(route.status).toBe('already_at_target');
        } else {
          expect(route.status).toBe('found');
          if (route.status === 'found') shortestDurations.push(route.durationMonths);
        }
      }
    }
    expect(Math.max(...shortestDurations)).toBe(7);
  });

  it('does not change any shortest route among the three legacy locations', () => {
    const oldEdges = createM1Registry().m1Content()!.routeEdges;
    const newEdges = createM3MapRegistry().m1Content()!.routeEdges;
    const legacyIds = [
      'shinobi-m1:location-hidden-leaf',
      'shinobi-m1:location-river-crossing',
      'shinobi-m1:location-training-ground',
    ];

    for (const from of legacyIds) {
      for (const to of legacyIds) {
        expect(findRoute(newEdges, from, to)).toEqual(findRoute(oldEdges, from, to));
      }
    }
  });
});
