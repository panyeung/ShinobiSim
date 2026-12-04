import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { Group, Mesh, type MeshBasicMaterial } from 'three';

import {
  buildMapScene,
  disposeMapScene,
  mapEntityKey,
  updateMapScene,
  type MapScene,
  type MapSceneEntity,
} from '../../../src/app/mapRenderer';
import { projectM3Map } from '../../../src/simulation/core/queries';
import type { M3MapProjection } from '../../../src/simulation/core/queries';
import { createM3MapRegistry } from '../../../src/simulation/core/registry';
import { createM3World } from '../../../src/simulation/core/state';

const registry = createM3MapRegistry();
const productionProjection = projectM3Map(createM3World({ seed: 'map-renderer-scene', registry }), registry);

function entity(scene: MapScene, kind: MapSceneEntity['kind'], entityId: string): MapSceneEntity {
  const found = scene.entities.get(mapEntityKey(kind, entityId));
  if (!found) throw new Error(`Missing ${kind} entity ${entityId}`);
  return found;
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function signature(scene: MapScene): unknown {
  return [...scene.entities.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, record]) => ({
      key,
      name: record.object.name,
      type: record.object.type,
      position: record.object.position.toArray().map(round),
      rotation: record.object.quaternion.toArray().map(round),
      scale: record.object.scale.toArray().map(round),
      userData: record.object.userData,
    }));
}

function colorOf(scene: MapScene, kind: MapSceneEntity['kind'], entityId: string): string {
  const object = entity(scene, kind, entityId).object;
  if (!(object instanceof Mesh)) throw new Error(`Entity ${entityId} is not a mesh`);
  return (object.material as MeshBasicMaterial).color.getHexString();
}

function collectDisposables(scene: MapScene): {
  readonly geometries: Array<{ dispose: () => void }>;
  readonly materials: Array<{ dispose: () => void }>;
} {
  const geometries = new Set<{ dispose: () => void }>();
  const materials = new Set<{ dispose: () => void }>();
  scene.root.traverse((object) => {
    const candidate = object as {
      geometry?: { dispose: () => void };
      material?: { dispose: () => void } | Array<{ dispose: () => void }>;
    };
    if (candidate.geometry) geometries.add(candidate.geometry);
    if (Array.isArray(candidate.material)) candidate.material.forEach((material) => materials.add(material));
    else if (candidate.material) materials.add(candidate.material);
  });
  return { geometries: [...geometries], materials: [...materials] };
}

function makeProjection(overrides: Partial<M3MapProjection> = {}): M3MapProjection {
  return {
    revision: 1,
    monthIndex: 0,
    provinces: [],
    routes: [],
    settlements: [],
    characters: [],
    ...overrides,
  };
}

describe('M3 map scene graph', () => {
  it('maps every projected stable id to exactly one deterministic scene entity', () => {
    const scene = buildMapScene(productionProjection);

    expect(productionProjection.provinces).toHaveLength(8);
    expect(productionProjection.routes).toHaveLength(18);
    expect(productionProjection.settlements).toHaveLength(6);
    expect(productionProjection.characters).toHaveLength(6);
    expect(scene.entities.size).toBe(8 + 18 + 6 + 6);

    for (const { provinceId } of productionProjection.provinces) {
      expect(entity(scene, 'province', provinceId).object.name).toBe(`province:${provinceId}`);
    }
    for (const { edgeId } of productionProjection.routes) {
      expect(entity(scene, 'route', edgeId).object.name).toBe(`route:${edgeId}`);
    }
    for (const { settlementId } of productionProjection.settlements) {
      expect(entity(scene, 'settlement', settlementId).object.name).toBe(`settlement:${settlementId}`);
    }
    for (const { characterId } of productionProjection.characters) {
      expect(entity(scene, 'character', characterId).object.name).toBe(`character:${characterId}`);
    }
  });

  it('labels entities with approved abstract P/S positions and never with invented geography', () => {
    const scene = buildMapScene(productionProjection);

    const provinceLabels = productionProjection.provinces.map(({ provinceId }) => {
      const record = entity(scene, 'province', provinceId);
      const { label, displayKey } = record.object.userData as { label: string; displayKey: string };
      expect(label).toMatch(/^P[1-8]$/);
      expect(label).not.toBe(displayKey);
      return label;
    });
    expect(new Set(provinceLabels).size).toBe(8);

    const settlementLabels = productionProjection.settlements.map(({ settlementId }) => {
      const record = entity(scene, 'settlement', settlementId);
      const { label } = record.object.userData as { label: string };
      expect(label).toMatch(/^S[1-6]$/);
      return label;
    });
    expect(new Set(settlementLabels).size).toBe(6);
  });

  it('builds identical scene data from identical frozen projections', () => {
    const first = buildMapScene(productionProjection);
    const second = buildMapScene(productionProjection);

    expect(signature(first)).toEqual(signature(second));
    expect(Object.isFrozen(productionProjection)).toBe(true);
  });

  it('keeps stable object identity while province control and settlement population update', () => {
    const scene = buildMapScene(productionProjection);
    const provinceId = productionProjection.provinces[0]!.provinceId;
    const settlementId = productionProjection.settlements[0]!.settlementId;
    const provinceBefore = entity(scene, 'province', provinceId).object;
    const settlementBefore = entity(scene, 'settlement', settlementId).object;
    const colorBefore = colorOf(scene, 'province', provinceId);
    const scaleBefore = settlementBefore.scale.x;

    const updated: M3MapProjection = {
      ...productionProjection,
      revision: productionProjection.revision + 1,
      provinces: productionProjection.provinces.map((province, index) => index === 0
        ? { ...province, controlledByClanId: 'shinobi-m3:clan-test-control' }
        : province),
      settlements: productionProjection.settlements.map((settlement, index) => index === 0
        ? { ...settlement, population: settlement.population * 12 }
        : settlement),
    };
    updateMapScene(scene, updated);

    expect(entity(scene, 'province', provinceId).object).toBe(provinceBefore);
    expect(entity(scene, 'settlement', settlementId).object).toBe(settlementBefore);
    expect(colorOf(scene, 'province', provinceId)).not.toBe(colorBefore);
    expect(settlementBefore.scale.x).toBeGreaterThan(scaleBefore);
  });

  it('keeps stable identity for directed routes and records duration and endpoints', () => {
    const scene = buildMapScene(productionProjection);
    const route = productionProjection.routes[0]!;
    const recordBefore = entity(scene, 'route', route.edgeId).object;
    const userData = recordBefore.userData as {
      fromProvinceId: string;
      toProvinceId: string;
      durationMonths: number;
    };
    expect(userData.fromProvinceId).toBe(route.fromProvinceId);
    expect(userData.toProvinceId).toBe(route.toProvinceId);
    expect(userData.durationMonths).toBe(route.durationMonths);
    expect(recordBefore).toBeInstanceOf(Group);
    expect(recordBefore.children.some((child) => child.name.endsWith(':direction'))).toBe(true);

    updateMapScene(scene, { ...productionProjection, revision: productionProjection.revision + 1 });
    expect(entity(scene, 'route', route.edgeId).object).toBe(recordBefore);
  });

  it('uses the same stable control colour for provinces held by one clan', () => {
    const provinces = productionProjection.provinces.map((province, index) => ({
      ...province,
      controlledByClanId: index < 4 ? 'shinobi-m3:clan-alpha' : null,
    }));
    const scene = buildMapScene(makeProjection({ provinces }));

    const alphaColors = new Set(provinces.slice(0, 4).map(({ provinceId }) => colorOf(scene, 'province', provinceId)));
    expect(alphaColors.size).toBe(1);
    const neutralColors = new Set(provinces.slice(4).map(({ provinceId }) => colorOf(scene, 'province', provinceId)));
    expect(neutralColors.size).toBe(1);
    expect([...neutralColors][0]).not.toBe([...alphaColors][0]);

    const other = buildMapScene(makeProjection({
      provinces: provinces.map((province, index) => ({
        ...province,
        controlledByClanId: index < 4 ? 'shinobi-m3:clan-beta' : null,
      })),
    }));
    expect(colorOf(other, 'province', provinces[0]!.provinceId)).not.toBe([...alphaColors][0]);
  });

  it('places settlements in their province and reflects population and office data', () => {
    const scene = buildMapScene(productionProjection);
    for (const settlement of productionProjection.settlements) {
      const settlementObject = entity(scene, 'settlement', settlement.settlementId).object;
      const provinceObject = entity(scene, 'province', settlement.provinceId).object;
      const distance = Math.hypot(
        settlementObject.position.x - provinceObject.position.x,
        settlementObject.position.z - provinceObject.position.z,
      );
      expect(distance).toBeGreaterThan(0);
      expect(distance).toBeLessThan(3);
      const userData = settlementObject.userData as {
        population: number;
        authorityOfficeId: string;
        officeHolderCharacterId: string | null;
        stocks: unknown;
      };
      expect(userData.population).toBe(settlement.population);
      expect(userData.authorityOfficeId).toBe(settlement.authorityOfficeId);
      expect(userData.officeHolderCharacterId).toBe(settlement.officeHolderCharacterId);
      expect(userData.stocks).toEqual(settlement.stocks);
    }
  });

  it('distinguishes controlled living and deceased characters near their province', () => {
    const scene = buildMapScene(productionProjection);
    const controlled = productionProjection.characters.filter(({ controlled }) => controlled);
    expect(controlled).toHaveLength(1);
    for (const character of productionProjection.characters) {
      const characterObject = entity(scene, 'character', character.characterId).object;
      const provinceObject = entity(scene, 'province', character.provinceId).object;
      const distance = Math.hypot(
        characterObject.position.x - provinceObject.position.x,
        characterObject.position.z - provinceObject.position.z,
      );
      expect(distance).toBeGreaterThan(0);
      expect(distance).toBeLessThan(4);
    }
    const controlledColor = colorOf(scene, 'character', controlled[0]!.characterId);
    const otherLiving = productionProjection.characters.find((character) => !character.controlled && character.status === 'living');
    expect(otherLiving).toBeDefined();
    expect(colorOf(scene, 'character', otherLiving!.characterId)).not.toBe(controlledColor);
  });

  it('removes and disposes entities that leave the projection', () => {
    const twoProvinces = [
      { provinceId: 'province-b', displayKey: 'key.b', controlledByClanId: null },
      { provinceId: 'province-a', displayKey: 'key.a', controlledByClanId: null },
    ];
    const scene = buildMapScene(makeProjection({
      provinces: twoProvinces,
      routes: [{
        edgeId: 'edge-a-b',
        fromProvinceId: 'province-a',
        toProvinceId: 'province-b',
        durationMonths: 2,
      }],
      settlements: [{
        settlementId: 'settlement-a',
        provinceId: 'province-a',
        population: 1_000,
        authorityOfficeId: 'office-a',
        officeHolderCharacterId: null,
        stocks: [],
      }],
    }));

    const removed = [
      entity(scene, 'route', 'edge-a-b').object,
      entity(scene, 'settlement', 'settlement-a').object,
    ];
    const disposables = removed.flatMap((object) => {
      const found: Array<{ dispose: () => void }> = [];
      object.traverse((child) => {
        const candidate = child as {
          geometry?: { dispose: () => void };
          material?: { dispose: () => void } | Array<{ dispose: () => void }>;
        };
        if (candidate.geometry) found.push(candidate.geometry);
        if (Array.isArray(candidate.material)) found.push(...candidate.material);
        else if (candidate.material) found.push(candidate.material);
      });
      return found;
    });
    const spies = disposables.map((resource) => vi.spyOn(resource, 'dispose'));

    updateMapScene(scene, makeProjection({ provinces: [twoProvinces[1]!] }));

    expect(scene.entities.has(mapEntityKey('route', 'edge-a-b'))).toBe(false);
    expect(scene.entities.has(mapEntityKey('settlement', 'settlement-a'))).toBe(false);
    expect(scene.entities.has(mapEntityKey('province', 'province-b'))).toBe(false);
    expect(spies.every((spy) => spy.mock.calls.length > 0)).toBe(true);
  });

  it('disposes every geometry and material exactly once', () => {
    const scene = buildMapScene(productionProjection);
    const { geometries, materials } = collectDisposables(scene);
    expect(geometries.length).toBeGreaterThan(0);
    expect(materials.length).toBeGreaterThan(0);
    const geometrySpies = geometries.map((geometry) => vi.spyOn(geometry, 'dispose'));
    const materialSpies = materials.map((material) => vi.spyOn(material, 'dispose'));

    disposeMapScene(scene);

    expect(geometrySpies.every((spy) => spy.mock.calls.length === 1)).toBe(true);
    expect(materialSpies.every((spy) => spy.mock.calls.length === 1)).toBe(true);
    expect(scene.entities.size).toBe(0);
    expect(scene.root.children).toHaveLength(0);

    expect(() => disposeMapScene(scene)).not.toThrow();
    expect(geometrySpies.every((spy) => spy.mock.calls.length === 1)).toBe(true);
    expect(materialSpies.every((spy) => spy.mock.calls.length === 1)).toBe(true);
  });

  it('does not mutate the frozen projection', () => {
    const before = JSON.stringify(productionProjection);
    const scene = buildMapScene(productionProjection);
    updateMapScene(scene, productionProjection);
    expect(JSON.stringify(productionProjection)).toBe(before);
    expect(Object.isFrozen(productionProjection.provinces[0])).toBe(true);
  });

  it('keeps generated control, population and status changes deterministic and identity-stable', () => {
    const clanArbitrary = fc.option(fc.string({ minLength: 3, maxLength: 24 }), { nil: null });
    fc.assert(
      fc.property(
        fc.array(clanArbitrary, { minLength: 8, maxLength: 8 }),
        fc.array(fc.integer({ min: 0, max: 1_000_000_000 }), { minLength: 6, maxLength: 6 }),
        fc.array(fc.constantFrom('living', 'deceased'), { minLength: 6, maxLength: 6 }),
        fc.integer({ min: 0, max: 5 }),
        (clans, populations, statuses, controlledIndex) => {
          const projection = makeProjection({
            provinces: productionProjection.provinces.map((province, index) => ({
              ...province,
              controlledByClanId: clans[index] ?? null,
            })),
            routes: productionProjection.routes,
            settlements: productionProjection.settlements.map((settlement, index) => ({
              ...settlement,
              population: populations[index]!,
            })),
            characters: productionProjection.characters.map((character, index) => ({
              ...character,
              status: statuses[index]!,
              controlled: index === controlledIndex,
            })),
          });

          const first = buildMapScene(projection);
          const second = buildMapScene(projection);
          expect(signature(first)).toEqual(signature(second));

          const provinceObjects = projection.provinces.map(({ provinceId }) => entity(first, 'province', provinceId).object);
          const updated = makeProjection({
            ...projection,
            revision: projection.revision + 1,
            settlements: [...projection.settlements].reverse().map((settlement) => ({ ...settlement, population: 0 })),
          });
          updateMapScene(first, updated);
          projection.provinces.forEach(({ provinceId }, index) => {
            expect(entity(first, 'province', provinceId).object).toBe(provinceObjects[index]);
          });
          for (const settlement of updated.settlements) {
            const userData = entity(first, 'settlement', settlement.settlementId).object.userData as { population: number };
            expect(userData.population).toBe(0);
          }
        },
      ),
      { seed: 20261203, numRuns: 32 },
    );
  });
});
