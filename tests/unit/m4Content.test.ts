import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  ContentRegistry,
  createM3MapRegistry,
  type ContentPack,
  type JsonValue,
  type M3MapContent,
} from '../../src/simulation/core/registry';
import {
  M4_ARENA_PROVINCE_IDS,
  M4_CONTENT_PACK,
  M4_CONTENT_PACK_ID,
  M4_CONTENT_VERSION,
  createM4Registry,
  m4Content,
  type M4CombatOrderRule,
  type M4Technique,
} from '../../src/simulation/core/m4Content';

const BASE_PACK_IDS = ['core', 'shinobi-m1', 'shinobi-m3'] as const;
const ARENA_IDS = Array.from({ length: 8 }, (_, index) => `shinobi-m4:arena-p${index + 1}`);
const OFFICE_IDS = Array.from({ length: 6 }, (_, index) => `shinobi-m3:office-authority-s${index + 1}`);
const BASIC_STRIKE_ID = 'shinobi-m4:technique-basic-strike';
const BASIC_STRATEGY_ID = 'shinobi-m4:strategy-basic-aggressor';

/** Independent literal oracle; do not derive this from production constants. */
const EXPECTED_ARENA_PROVINCES = [
  'shinobi-m1:location-hidden-leaf',
  'shinobi-m1:location-river-crossing',
  'shinobi-m1:location-training-ground',
  'shinobi-m3:province-p4',
  'shinobi-m3:province-p5',
  'shinobi-m3:province-p6',
  'shinobi-m3:province-p7',
  'shinobi-m3:province-p8',
] as const;

const PINNED_BASE_PACK_HASHES = {
  core: 'sha256:15ef3c96c6b6cddd33ae6cc7befacc669b5219a71b881cc46d692b30ed533199',
  'shinobi-m1': 'sha256:198f31fd4dc3dff186914a6305a75ff392ac4d1bdf846160f563eda2568a70a7',
  'shinobi-m3': 'sha256:02d09654fb681810ea72ec6a25c5bf2d8a3b7f16e3660e4bd72401def23ed3f8',
} as const;
const PINNED_M3_MANIFEST_HASH = 'sha256:72e3c33f76de1d466de805cc3c30ac66e20d30291c9c2ca30395e2afe5c7a672';

function rewriteStrategyRules(
  data: JsonValue,
  update: (rule: M4CombatOrderRule) => M4CombatOrderRule,
): JsonValue {
  const record = data as Record<string, JsonValue>;
  const rules = (record.rules as unknown as M4CombatOrderRule[]).map(update);
  return { ...record, rules: rules as unknown as JsonValue } as JsonValue;
}

function addStrategyRuleField(
  data: JsonValue,
  field: string,
  value: JsonValue,
): JsonValue {
  const record = data as Record<string, JsonValue>;
  const rules = record.rules as unknown as Record<string, JsonValue>[];
  return {
    ...record,
    rules: rules.map((rule) => ({ ...rule, [field]: value })) as unknown as JsonValue,
  } as JsonValue;
}

function replaceDefinition(
  pack: ContentPack,
  definitionId: string,
  update: (definition: ContentPack['definitions'][number]) => ContentPack['definitions'][number],
): ContentPack {
  return {
    ...pack,
    definitions: pack.definitions.map((definition) =>
      definition.id === definitionId ? update(definition) : definition),
  };
}

function replaceDefinitionData(
  pack: ContentPack,
  definitionId: string,
  update: (data: JsonValue) => JsonValue,
): ContentPack {
  return replaceDefinition(pack, definitionId, (definition) => ({
    ...definition,
    data: update(definition.data),
  }));
}

function packWithExtraDefinition(
  pack: ContentPack,
  definition: ContentPack['definitions'][number],
): ContentPack {
  return { ...pack, definitions: [...pack.definitions, definition] };
}

function packsOf(registry: ContentRegistry): ContentPack[] {
  return registry.manifest().packs.map(({ id, version }) => ({
    id,
    version,
    definitions: registry.definitions().filter((definition) => definition.id.startsWith(`${id}:`)),
  }));
}

function combinedRegistry(pack: ContentPack): ContentRegistry {
  return createM4Registry(createM3MapRegistry(), pack);
}

function boundContent(pack: ContentPack) {
  return m4Content(combinedRegistry(pack));
}

function m4Definitions(pack: ContentPack) {
  return pack.definitions.filter((definition) => definition.id.startsWith(`${M4_CONTENT_PACK_ID}:`));
}

/** Supplies a deliberately inconsistent M3 projection without editing M3 content. */
function registryWithM3Map(
  registry: ContentRegistry,
  update: (map: M3MapContent) => M3MapContent,
): ContentRegistry {
  class M3MapOverrideRegistry extends ContentRegistry {
    constructor() {
      super(packsOf(registry));
    }

    override m3Map(): M3MapContent {
      return update(super.m3Map());
    }
  }

  return new M3MapOverrideRegistry();
}

describe('M4 content pack composition', () => {
  it('combines the pinned M3 packs with a new shinobi-m4 pack without changing core, M1 or M3', () => {
    const m3Registry = createM3MapRegistry();
    const combined = createM4Registry();
    const m3Manifest = m3Registry.manifest();
    const combinedManifest = combined.manifest();

    expect(M4_CONTENT_PACK.id).toBe('shinobi-m4');
    expect(M4_CONTENT_PACK.version).toBe('1.0.0');
    expect(M4_CONTENT_VERSION).toBe('1.0.0');
    expect(m3Manifest.packs.map(({ id, hash }) => [id, hash]))
      .toEqual(Object.entries(PINNED_BASE_PACK_HASHES));
    expect(m3Manifest.hash).toBe(PINNED_M3_MANIFEST_HASH);
    expect(combinedManifest.packs.map(({ id }) => id)).toEqual([
      'core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4',
    ]);
    for (const basePack of m3Manifest.packs) {
      expect(combinedManifest.packs.find(({ id }) => id === basePack.id)).toEqual(basePack);
      expect(combinedManifest.packs.find(({ id }) => id === basePack.id)?.hash)
        .toBe(PINNED_BASE_PACK_HASHES[basePack.id as keyof typeof PINNED_BASE_PACK_HASHES]);
    }
    expect(combinedManifest.packs.find(({ id }) => id === M4_CONTENT_PACK_ID)?.version)
      .toBe(M4_CONTENT_VERSION);
    expect(combinedManifest.hash).not.toBe(m3Manifest.hash);

    expect(combined.definitions().filter((definition) => !definition.id.startsWith('shinobi-m4:')))
      .toEqual(m3Registry.definitions());
    expect(combined.m3Map()).toEqual(m3Registry.m3Map());

    const repeated = createM4Registry();
    expect(repeated.manifest()).toEqual(combinedManifest);
    expect(repeated.definitions()).toEqual(combined.definitions());
  });

  it('leaves every M3 pack hash unchanged when any single M4 definition changes', () => {
    const baseline = createM4Registry();
    const baselineManifest = baseline.manifest();
    const baselineHashes = new Map(baselineManifest.packs.map(({ id, hash }) => [id, hash]));
    const definitions = m4Definitions(M4_CONTENT_PACK);

    expect(definitions.length).toBeGreaterThan(0);
    for (const [index, definition] of definitions.entries()) {
      const mutated = replaceDefinition(M4_CONTENT_PACK, definition.id, (entry) => ({
        ...entry,
        version: `${entry.version}-test-${index}`,
      }));
      const manifest = combinedRegistry(mutated).manifest();
      expect(manifest.hash, definition.id).not.toBe(baselineManifest.hash);

      const dataMutated = replaceDefinitionData(M4_CONTENT_PACK, definition.id, (data) => ({
        ...(data as Record<string, JsonValue>),
        contentProbe: index,
      }));
      const dataManifest = combinedRegistry(dataMutated).manifest();
      expect(dataManifest.hash, `${definition.id}/data`).not.toBe(baselineManifest.hash);

      for (const packId of BASE_PACK_IDS) {
        expect(manifest.packs.find(({ id }) => id === packId)?.hash, `${definition.id}/${packId}`)
          .toBe(baselineHashes.get(packId));
        expect(dataManifest.packs.find(({ id }) => id === packId)?.hash, `${definition.id}/data/${packId}`)
          .toBe(baselineHashes.get(packId));
      }
      expect(manifest.packs.find(({ id }) => id === M4_CONTENT_PACK_ID)?.hash, definition.id)
        .not.toBe(baselineHashes.get(M4_CONTENT_PACK_ID));
    }

    fc.assert(fc.property(
      fc.integer({ min: 0, max: definitions.length - 1 }),
      fc.string({ minLength: 1, maxLength: 12 }),
      (index, token) => {
        const target = definitions[index]!;
        const mutated = replaceDefinition(M4_CONTENT_PACK, target.id, (entry) => ({
          ...entry,
          version: `${entry.version}-${token}`,
        }));
        const manifest = combinedRegistry(mutated).manifest();
        expect(manifest.hash).not.toBe(baselineManifest.hash);
        for (const packId of BASE_PACK_IDS) {
          expect(manifest.packs.find(({ id }) => id === packId)?.hash).toBe(baselineHashes.get(packId));
        }
      },
    ), { seed: 20261205, numRuns: 40 });
  });
});

describe('M4 arenas', () => {
  it('defines exactly the eight approved arena-to-province mappings', () => {
    const content = m4Content();
    const pinned = createM3MapRegistry();
    const pinnedLocations = pinned.m1Content()!.locations.map(({ locationId }) => locationId);
    const pinnedProvinceIds = pinned.m3Map().provinceIds;

    expect([...M4_ARENA_PROVINCE_IDS]).toEqual([...EXPECTED_ARENA_PROVINCES]);
    expect(new Set(EXPECTED_ARENA_PROVINCES).size).toBe(8);
    expect(ARENA_IDS.map((arenaId) => ({
      arenaId,
      provinceId: content.arena(arenaId).provinceId,
    }))).toEqual(EXPECTED_ARENA_PROVINCES.map((provinceId, index) => ({
      arenaId: `shinobi-m4:arena-p${index + 1}`,
      provinceId,
    })));
    expect(content.arena(ARENA_IDS[0]!)).toEqual({
      arenaId: 'shinobi-m4:arena-p1',
      provinceId: 'shinobi-m1:location-hidden-leaf',
      initialDistance: 'middle',
      exits: [{ exitId: 'main', open: true }],
      hitModifierBP: 0,
    });
    fc.assert(fc.property(fc.integer({ min: 0, max: 7 }), (index) => {
      const arena = content.arena(ARENA_IDS[index]!);
      expect(arena.arenaId).toBe(ARENA_IDS[index]);
      expect(arena.provinceId).toBe(EXPECTED_ARENA_PROVINCES[index]);
      expect(pinnedLocations).toContain(arena.provinceId);
      expect(pinnedProvinceIds).toContain(arena.provinceId);
      expect(arena.initialDistance).toBe('middle');
      expect(arena.exits).toEqual([{ exitId: 'main', open: true }]);
      expect(arena.hitModifierBP).toBe(0);
      expect(Object.isFrozen(arena)).toBe(true);
      expect(Object.isFrozen(arena.exits)).toBe(true);
      expect(Object.isFrozen(arena.exits[0])).toBe(true);
    }), { seed: 20261205, numRuns: 24 });
    expect(() => content.arena('shinobi-m4:arena-p9')).toThrow(/unknown m4 arena/i);
  });

  it('rejects an arena province missing from the supplied M3 map projection', () => {
    const droppedProvinceId = 'shinobi-m3:province-p8';
    const registry = registryWithM3Map(createM4Registry(), (map) => ({
      ...map,
      provinceIds: map.provinceIds.filter((provinceId) => provinceId !== droppedProvinceId),
    }));

    expect(() => m4Content(registry)).toThrow(new RegExp(`province-p8.*supplied|supplied.*province-p8`, 'i'));
  });

  it('rejects a renamed, missing, duplicated, misplaced or malformed arena', () => {
    const renamed = replaceDefinition(M4_CONTENT_PACK, 'shinobi-m4:arena-p8', (definition) => ({
      ...definition,
      id: 'shinobi-m4:arena-p9',
      data: { ...(definition.data as Record<string, JsonValue>), arenaId: 'shinobi-m4:arena-p9' },
    }));
    expect(() => boundContent(renamed)).toThrow(/arena-p8|eight/i);

    const missing = {
      ...M4_CONTENT_PACK,
      definitions: M4_CONTENT_PACK.definitions.filter(({ id }) => id !== 'shinobi-m4:arena-p4'),
    };
    expect(() => boundContent(missing)).toThrow(/arena-p4|eight/i);

    const mismatchedId = replaceDefinitionData(M4_CONTENT_PACK, 'shinobi-m4:arena-p1', (data) => ({
      ...(data as Record<string, JsonValue>),
      arenaId: 'shinobi-m4:arena-p2',
    }));
    expect(() => boundContent(mismatchedId)).toThrow(/arena.*id|id.*arena/i);

    const wrongProvince = replaceDefinitionData(M4_CONTENT_PACK, 'shinobi-m4:arena-p1', (data) => ({
      ...(data as Record<string, JsonValue>),
      provinceId: 'shinobi-m3:province-p4',
    }));
    expect(() => boundContent(wrongProvince)).toThrow(/province/i);

    const duplicateArena = packWithExtraDefinition(
      M4_CONTENT_PACK,
      {
        id: 'shinobi-m4:arena-p1-copy',
        kind: 'm4_arena',
        version: '1.0.0',
        data: { ...(M4_CONTENT_PACK.definitions[0]!.data as Record<string, JsonValue>) },
      },
    );
    expect(() => boundContent(duplicateArena)).toThrow(/arena/i);

    const extraField = replaceDefinitionData(M4_CONTENT_PACK, 'shinobi-m4:arena-p1', (data) => ({
      ...(data as Record<string, JsonValue>),
      forged: true,
    }));
    expect(() => boundContent(extraField)).toThrow();

    const duplicateExit = replaceDefinitionData(M4_CONTENT_PACK, 'shinobi-m4:arena-p1', (data) => ({
      ...(data as Record<string, JsonValue>),
      exits: [{ exitId: 'main', open: true }, { exitId: 'main', open: false }],
    }));
    expect(() => boundContent(duplicateExit)).toThrow();
  });
});

describe('M4 techniques and NPC strategy', () => {
  it('binds at least one conservative technique with resolving references', () => {
    const content = m4Content();
    const techniques = content.techniques();
    const ids = new Set(techniques.map(({ techniqueId }) => techniqueId));

    expect(techniques.length).toBeGreaterThanOrEqual(1);
    expect(ids.has(BASIC_STRIKE_ID)).toBe(true);
    expect(techniques.find(({ techniqueId }) => techniqueId === BASIC_STRIKE_ID)).toEqual({
      techniqueId: BASIC_STRIKE_ID,
      allowedDistances: ['close', 'middle'],
      energyCost: 50,
      skillId: 'taijutsu',
      hitModifierBP: 0,
      damageType: 'blunt',
      injuryArea: 'torso',
      targetRuleId: 'hostile_living',
      counterTechniqueIds: [],
    });
    for (const technique of techniques) {
      expect(technique.allowedDistances.length).toBeGreaterThanOrEqual(1);
      expect(technique.allowedDistances.length).toBeLessThanOrEqual(3);
      expect(new Set(technique.allowedDistances).size).toBe(technique.allowedDistances.length);
      expect(technique.allowedDistances.every((distance) =>
        distance === 'close' || distance === 'middle' || distance === 'far')).toBe(true);
      expect(Number.isInteger(technique.energyCost)).toBe(true);
      expect(technique.energyCost).toBeGreaterThanOrEqual(0);
      expect(technique.energyCost).toBeLessThanOrEqual(1_000);
      expect(Number.isInteger(technique.hitModifierBP)).toBe(true);
      expect(technique.hitModifierBP).toBeGreaterThanOrEqual(-10_000);
      expect(technique.hitModifierBP).toBeLessThanOrEqual(10_000);
      expect(technique.counterTechniqueIds).toEqual([...technique.counterTechniqueIds].sort());
      for (const counterId of technique.counterTechniqueIds) {
        expect(ids.has(counterId), `${technique.techniqueId} -> ${counterId}`).toBe(true);
      }
      expect(Object.isFrozen(technique)).toBe(true);
      expect(Object.isFrozen(technique.allowedDistances)).toBe(true);
      expect(Object.isFrozen(technique.counterTechniqueIds)).toBe(true);
    }
  });

  it('binds one deterministic NPC strategy whose rules are bounded and resolve techniques', () => {
    const content = m4Content();
    const techniqueIds = new Set(content.techniques().map(({ techniqueId }) => techniqueId));
    const strategy = content.strategy(BASIC_STRATEGY_ID);

    expect(strategy.strategyId).toBe(BASIC_STRATEGY_ID);
    expect(strategy.rules.length).toBeGreaterThanOrEqual(1);
    expect(strategy.rules.length).toBeLessThanOrEqual(8);
    expect(strategy.rules.at(-1)).toEqual({
      condition: { kind: 'always' },
      actionId: 'guard',
      techniqueId: null,
    });
    for (const rule of strategy.rules) {
      expect(Object.keys(rule).sort()).toEqual(['actionId', 'condition', 'techniqueId']);
      if (rule.actionId === 'strike') {
        expect(rule.techniqueId).not.toBeNull();
        expect(techniqueIds.has(rule.techniqueId!)).toBe(true);
      } else {
        expect(rule.techniqueId).toBeNull();
      }
    }
    expect(Object.isFrozen(strategy)).toBe(true);
    expect(Object.isFrozen(strategy.rules)).toBe(true);
    expect(strategy.rules.every((rule) => Object.isFrozen(rule))).toBe(true);
    expect(() => content.strategy('shinobi-m4:strategy-missing')).toThrow(/unknown m4 strategy/i);
  });

  it('rejects a valid counter relationship until the resolver can execute counters', () => {
    const withCounter = replaceDefinition(
      packWithExtraDefinition(M4_CONTENT_PACK, {
        id: 'shinobi-m4:technique-basic-block',
        kind: 'm4_technique',
        version: '1.0.0',
        data: {
          techniqueId: 'shinobi-m4:technique-basic-block',
          allowedDistances: ['close'],
          energyCost: 25,
          skillId: 'taijutsu',
          hitModifierBP: 0,
          damageType: 'blunt',
          injuryArea: 'arm',
          targetRuleId: 'hostile_living',
          counterTechniqueIds: [BASIC_STRIKE_ID],
        },
      }),
      BASIC_STRIKE_ID,
      (definition) => ({
        ...definition,
        data: {
          ...(definition.data as Record<string, JsonValue>),
          counterTechniqueIds: ['shinobi-m4:technique-basic-block'],
        },
      }),
    );

    expect(() => boundContent(withCounter)).toThrow(/unsupported counters/i);
  });

  it('rejects well-formed technique metadata that the resolver does not execute', () => {
    const unsupported = [
      { targetRuleId: 'ally_incapacitated' },
      { targetRuleId: 'self' },
      { targetRuleId: 'none' },
      { damageType: 'cutting' },
      { damageType: 'piercing' },
      { counterTechniqueIds: [BASIC_STRIKE_ID] },
    ] as const;

    const expectUnsupported = (patch: (typeof unsupported)[number]) => {
      const pack = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRIKE_ID, (data) => ({
        ...(data as Record<string, JsonValue>),
        ...patch,
      }) as JsonValue);
      expect(() => boundContent(pack)).toThrow(/unsupported/i);
    };
    for (const patch of unsupported) expectUnsupported(patch);
    fc.assert(fc.property(fc.constantFrom(...unsupported), expectUnsupported), { numRuns: 30 });
  });

  it('accepts the implemented incapacitated-hostile target rule', () => {
    const pack = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRIKE_ID, (data) => ({
      ...(data as Record<string, JsonValue>),
      targetRuleId: 'hostile_incapacitated',
    }) as JsonValue);

    expect(boundContent(pack).techniques().find(({ techniqueId }) => techniqueId === BASIC_STRIKE_ID)
      ?.targetRuleId).toBe('hostile_incapacitated');
  });

  it('rejects malformed techniques, unresolved references and malformed strategies', () => {
    const unknownCounter = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRIKE_ID, (data) => ({
      ...(data as Record<string, JsonValue>),
      counterTechniqueIds: ['shinobi-m4:technique-missing'],
    }));
    expect(() => boundContent(unknownCounter)).toThrow(/technique|counter/i);

    const unsortedCounters = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRIKE_ID, (data) => ({
      ...(data as Record<string, JsonValue>),
      counterTechniqueIds: ['shinobi-m4:technique-z', 'shinobi-m4:technique-a'],
    }));
    expect(() => boundContent(unsortedCounters)).toThrow(/technique|counter/i);

    const duplicateDistance = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRIKE_ID, (data) => ({
      ...(data as Record<string, JsonValue>),
      allowedDistances: ['close', 'close'],
    }));
    expect(() => boundContent(duplicateDistance)).toThrow();

    const excessiveEnergy = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRIKE_ID, (data) => ({
      ...(data as Record<string, JsonValue>),
      energyCost: 1_001,
    }));
    expect(() => boundContent(excessiveEnergy)).toThrow();

    const mismatchedTechniqueId = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRIKE_ID, (data) => ({
      ...(data as Record<string, JsonValue>),
      techniqueId: 'shinobi-m4:technique-other',
    }));
    expect(() => boundContent(mismatchedTechniqueId)).toThrow(/technique.*id|id.*technique/i);

    const noFallback = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRATEGY_ID, (data) =>
      rewriteStrategyRules(data, (rule) => ({
        ...rule,
        actionId: 'strike',
        techniqueId: BASIC_STRIKE_ID,
      })));
    expect(() => boundContent(noFallback)).toThrow(/guard/i);

    const unknownStrategyTechnique = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRATEGY_ID, (data) =>
      rewriteStrategyRules(data, (rule) => rule.actionId === 'strike'
        ? { ...rule, techniqueId: 'shinobi-m4:technique-missing' }
        : rule));
    expect(() => boundContent(unknownStrategyTechnique)).toThrow(/technique/i);

    const nullTargetField = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRATEGY_ID, (data) =>
      addStrategyRuleField(data, 'targetId', null));
    expect(() => boundContent(nullTargetField)).toThrow(/targetId|unrecognized|target/i);

    const targetedStrategy = replaceDefinitionData(M4_CONTENT_PACK, BASIC_STRATEGY_ID, (data) =>
      addStrategyRuleField(data, 'targetId', 'shinobi-m1:character-sakura'));
    expect(() => boundContent(targetedStrategy)).toThrow(/targetId|unrecognized|target/i);
  });
});

describe('M4 office combat authority overlays', () => {
  it('maps the six S1-S6 offices to the pinned settlement provinces', () => {
    const content = m4Content();
    const base = createM3MapRegistry();
    const map = base.m3Map();

    expect(base.manifest().packs.some(({ id }) => id === M4_CONTENT_PACK_ID)).toBe(false);
    expect(m4Definitions(M4_CONTENT_PACK).filter(({ kind }) => kind === 'm4_office_authority')).toHaveLength(6);
    expect(map.offices.map(({ officeId }) => officeId)).toEqual(OFFICE_IDS);
    fc.assert(fc.property(fc.integer({ min: 0, max: 5 }), (index) => {
      const officeId = OFFICE_IDS[index]!;
      const office = map.offices[index]!;
      const settlement = map.settlements.find(({ settlementId }) => settlementId === office.settlementId)!;
      const province = content.combatProvinceByOffice(officeId);
      expect(province).toBe(settlement.provinceId);
      expect(province).toBe(EXPECTED_ARENA_PROVINCES[index]);
      expect(`combat.command:${province}`).toBe(`combat.command:${settlement.provinceId}`);
    }), { seed: 20261205, numRuns: 24 });
    expect(content.combatProvinceByOffice('shinobi-m3:office-authority-s7')).toBeNull();
    expect(content.combatProvinceByOffice('shinobi-m1:character-sakura')).toBeNull();
  });

  it('rejects the wrong office count, unknown offices and mismatched settlement provinces', () => {
    const fiveOverlays = {
      ...M4_CONTENT_PACK,
      definitions: M4_CONTENT_PACK.definitions.filter(({ id }) => id !== 'shinobi-m4:office-authority-s6'),
    };
    expect(() => boundContent(fiveOverlays)).toThrow(/six|office/i);

    const unknownOffice = replaceDefinitionData(
      M4_CONTENT_PACK,
      'shinobi-m4:office-authority-s1',
      (data) => ({
        ...(data as Record<string, JsonValue>),
        officeId: 'shinobi-m3:office-authority-s7',
      }),
    );
    expect(() => boundContent(unknownOffice)).toThrow(/office/i);

    const wrongProvince = replaceDefinitionData(
      M4_CONTENT_PACK,
      'shinobi-m4:office-authority-s2',
      (data) => ({
        ...(data as Record<string, JsonValue>),
        combatProvinceId: 'shinobi-m1:location-hidden-leaf',
      }),
    );
    expect(() => boundContent(wrongProvince)).toThrow(/province|settlement/i);

    const duplicateOffice = packWithExtraDefinition(
      M4_CONTENT_PACK,
      {
        id: 'shinobi-m4:office-authority-s1-copy',
        kind: 'm4_office_authority',
        version: '1.0.0',
        data: { ...(M4_CONTENT_PACK.definitions.find(({ kind }) => kind === 'm4_office_authority')!.data as Record<string, JsonValue>) },
      },
    );
    expect(() => boundContent(duplicateOffice)).toThrow(/office/i);
  });
});

describe('M4 content strictness, immutability and determinism', () => {
  it('rejects an absent M4 pack, a wrong pack version, unknown M4 kinds and misplaced M4 definitions', () => {
    const m3Registry = createM3MapRegistry();
    const m3OnlyPacks = packsOf(m3Registry);
    expect(() => m4Content(new ContentRegistry(m3OnlyPacks))).toThrow(/shinobi-m4|m4 pack/i);

    const wrongVersion = { ...M4_CONTENT_PACK, version: '0.9.0' };
    expect(() => boundContent(wrongVersion)).toThrow(/version|1\.0\.0/i);

    const unknownKind = packWithExtraDefinition(M4_CONTENT_PACK, {
      id: 'shinobi-m4:weapon-forged',
      kind: 'm4_weapon',
      version: '1.0.0',
      data: { weaponId: 'shinobi-m4:weapon-forged' },
    });
    expect(() => boundContent(unknownKind)).toThrow(/kind|closed|m4/i);

    const combined = createM4Registry();
    const forgedPacks = packsOf(combined).map((pack) => pack.id === 'shinobi-m3'
      ? {
        ...pack,
        definitions: [...pack.definitions, {
          id: 'shinobi-m3:arena-forged',
          kind: 'm4_arena',
          version: '1.0.0',
          data: { ...(M4_CONTENT_PACK.definitions[0]!.data as Record<string, JsonValue>) },
        }],
      }
      : pack);
    expect(() => m4Content(new ContentRegistry(forgedPacks))).toThrow(/shinobi-m4|misplaced/i);

    const misplacedPack = packWithExtraDefinition(M4_CONTENT_PACK, {
      id: 'core:arena-forged',
      kind: 'm4_arena',
      version: '1.0.0',
      data: { ...(M4_CONTENT_PACK.definitions[0]!.data as Record<string, JsonValue>) },
    });
    expect(() => createM4Registry(createM3MapRegistry(), misplacedPack))
      .toThrow(/misplaced|namespaced/i);
  });

  it('is deterministic and deeply immutable', () => {
    const first = m4Content();
    const second = m4Content();

    expect(second.techniques()).toEqual(first.techniques());
    expect(second.strategy(BASIC_STRATEGY_ID)).toEqual(first.strategy(BASIC_STRATEGY_ID));
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(M4_CONTENT_PACK)).toBe(true);
    expect(Object.isFrozen(M4_CONTENT_PACK.definitions)).toBe(true);
    expect(Object.isFrozen(M4_CONTENT_PACK.definitions[0]!.data)).toBe(true);
    expect(Object.isFrozen(first.techniques())).toBe(true);
    expect(() => (first.techniques() as M4Technique[]).push(
      first.techniques()[0]!,
    )).toThrow();
    const arena = first.arena('shinobi-m4:arena-p1');
    expect(() => {
      (arena.exits[0] as { open: boolean }).open = false;
    }).toThrow();
  });

  it('hashes a reordered M4 definition list identically', () => {
    const reversed: ContentPack = {
      ...M4_CONTENT_PACK,
      definitions: [...M4_CONTENT_PACK.definitions].reverse(),
    };
    expect(combinedRegistry(reversed).manifest()).toEqual(createM4Registry().manifest());
  });
});
