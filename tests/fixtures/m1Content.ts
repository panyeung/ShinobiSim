import { ContentRegistry, type ContentPack } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';

export const M1_TEST_LOCATIONS = ['home', 'forest', 'river', 'mountain'] as const;
const locations = M1_TEST_LOCATIONS;
const skills = ['ninjutsu', 'taijutsu', 'genjutsu', 'strategy'] as const;

export const M1_TEST_ROUTE_EDGES = [
  ...locations.map((location, index) => ({
    edgeId: `m1test:route-${location}-next`,
    fromLocationId: `m1test:location-${location}`,
    toLocationId: `m1test:location-${locations[(index + 1) % locations.length]}`,
    durationMonths: index === 0 ? 2 : 1,
  })),
  ...locations.slice(0, -1).map((location, index) => ({
    edgeId: `m1test:route-${location}-skip`,
    fromLocationId: `m1test:location-${location}`,
    toLocationId: `m1test:location-${locations[(index + 2) % locations.length]}`,
    durationMonths: 3,
  })),
];

const goals = [
  ...skills.map((skill) => ({
    id: `m1test:goal.train-${skill}`,
    kind: 'goal_template',
    version: '1.0.0',
    data: { kind: 'improve_skill', skillId: skill, targetXP: 24 },
  })),
  ...locations.map((location, index) => ({
    id: `m1test:goal.travel-${location}`,
    kind: 'goal_template',
    version: '1.0.0',
    data: {
      kind: 'reach_location',
      targetLocationIds: [
        `m1test:location-${locations[(index + 1) % locations.length]}`,
        `m1test:location-${locations[(index + 2) % locations.length]}`,
      ],
    },
  })),
];

export const M1_TEST_PACK: ContentPack = {
  id: 'm1test',
  version: '1.0.0',
  definitions: [
    ...locations.map((location) => ({
      id: `m1test:location-${location}`,
      kind: 'location',
      version: '1.0.0',
      data: { displayKey: `location.${location}` },
    })),
    ...M1_TEST_ROUTE_EDGES.map((edge) => ({
      id: edge.edgeId,
      kind: 'route_edge',
      version: '1.0.0',
      data: {
        fromLocationId: edge.fromLocationId,
        toLocationId: edge.toLocationId,
        durationMonths: edge.durationMonths,
      },
    })),
    ...goals,
    ...['alpha', 'beta', 'gamma'].map((name, index) => ({
      id: `m1test:character-${name}`,
      kind: 'character_template',
      version: '1.0.0',
      data: {
        initialLocationIds: [`m1test:location-${locations[index]}`],
        birthMonthOffset: -240 - index * 12,
        aptitudeRangeBP: [10000, 10000],
        attributeRanges: { strength: [5000, 5000], agility: [5000, 5000] },
        goalTemplateIds: goals.map((goal) => goal.id),
      },
    })),
  ],
};

export function createM1TestRegistry(version = M1_TEST_PACK.version): ContentRegistry {
  return new ContentRegistry([{ ...M1_TEST_PACK, version }]);
}

export function createM1TestWorld(seed: string, contentVersion?: string) {
  return createWorld({ seed, registry: createM1TestRegistry(contentVersion) });
}

export function createM1TestWorldWithTrainingTarget(seed: string, targetXP: number) {
  const pack: ContentPack = {
    ...M1_TEST_PACK,
    version: `training-${targetXP}`,
    definitions: M1_TEST_PACK.definitions.map((definition) => {
      if (definition.kind !== 'goal_template' || typeof definition.data !== 'object' || definition.data === null || Array.isArray(definition.data) || definition.data.kind !== 'improve_skill') return definition;
      return { ...definition, data: { ...definition.data, targetXP } };
    }),
  };
  return createWorld({ seed, registry: new ContentRegistry([pack]) });
}

export function createM1PerformanceWorld(seed: string) {
  const locationIds = Array.from(
    { length: 16 },
    (_, index) => `m1perf:location-${index.toString().padStart(2, '0')}`,
  );
  const skills = ['ninjutsu', 'taijutsu', 'genjutsu', 'strategy'];
  const definitions = [
    ...locationIds.map((locationId) => ({
      id: locationId,
      kind: 'location',
      version: '1.0.0',
      data: { displayKey: locationId },
    })),
    ...Array.from({ length: 64 }, (_, edgeIndex) => {
      const fromIndex = edgeIndex < 16 ? edgeIndex : Math.floor((edgeIndex - 16) / 3);
      const offset = edgeIndex < 16 ? 1 : 2 + ((edgeIndex - 16) % 3);
      return {
        id: `m1perf:route-${edgeIndex.toString().padStart(2, '0')}`,
        kind: 'route_edge',
        version: '1.0.0',
        data: {
          fromLocationId: locationIds[fromIndex]!,
          toLocationId: locationIds[(fromIndex + offset) % locationIds.length]!,
          durationMonths: edgeIndex < 16 ? 1 : 2 + (edgeIndex % 3),
        },
      };
    }),
    ...skills.map((skill) => ({
      id: `m1perf:goal-train-${skill}`,
      kind: 'goal_template',
      version: '1.0.0',
      data: { kind: 'improve_skill', skillId: skill, targetXP: 240 },
    })),
    ...Array.from({ length: 4 }, (_, index) => ({
      id: `m1perf:goal-travel-${index}`,
      kind: 'goal_template',
      version: '1.0.0',
      data: { kind: 'reach_location', targetLocationIds: locationIds },
    })),
    ...Array.from({ length: 32 }, (_, index) => ({
      id: `m1perf:character-${index.toString().padStart(2, '0')}`,
      kind: 'character_template',
      version: '1.0.0',
      data: {
        initialLocationIds: [locationIds[index % locationIds.length]],
        birthMonthOffset: -240 - (index % 12),
        aptitudeRangeBP: [10000, 10000],
        attributeRanges: { strength: [5000, 5000], agility: [5000, 5000] },
        goalTemplateIds: [
          ...skills.map((skill) => `m1perf:goal-train-${skill}`),
          ...Array.from({ length: 4 }, (_, goalIndex) => `m1perf:goal-travel-${goalIndex}`),
        ],
      },
    })),
  ];
  const registry = new ContentRegistry([{ id: 'm1perf', version: '1.0.0', definitions }]);
  return createWorld({ seed, registry });
}

export function createM1StarvationWorld(seed: string) {
  const skills = Array.from({ length: 7 }, (_, index) => `skill-${index.toString().padStart(2, '0')}`);
  const locations = ['home', 'east'] as const;
  const skillGoals = skills.map((skill) => ({
    id: `m1starvation:goal-${skill}`,
    kind: 'goal_template',
    version: '1.0.0',
    data: { kind: 'improve_skill', skillId: skill, targetXP: 24 },
  }));
  const travelGoal = {
    id: 'm1starvation:goal-travel',
    kind: 'goal_template',
    version: '1.0.0',
    data: {
      kind: 'reach_location',
      targetLocationIds: ['m1starvation:location-home', 'm1starvation:location-east'],
    },
  };
  const definitions = [
    ...locations.map((location) => ({
      id: `m1starvation:location-${location}`,
      kind: 'location',
      version: '1.0.0',
      data: { displayKey: `location.${location}` },
    })),
    {
      id: 'm1starvation:route-home-east',
      kind: 'route_edge',
      version: '1.0.0',
      data: {
        fromLocationId: 'm1starvation:location-home',
        toLocationId: 'm1starvation:location-east',
        durationMonths: 12,
      },
    },
    {
      id: 'm1starvation:route-east-home',
      kind: 'route_edge',
      version: '1.0.0',
      data: {
        fromLocationId: 'm1starvation:location-east',
        toLocationId: 'm1starvation:location-home',
        durationMonths: 12,
      },
    },
    ...skillGoals,
    travelGoal,
    ...['alpha', 'beta', 'gamma'].map((name, index) => ({
      id: `m1starvation:character-${name}`,
      kind: 'character_template',
      version: '1.0.0',
      data: {
        initialLocationIds: ['m1starvation:location-home'],
        birthMonthOffset: -240 - index * 12,
        aptitudeRangeBP: [10000, 10000],
        attributeRanges: { strength: [5000, 5000], agility: [5000, 5000] },
        goalTemplateIds: [...skillGoals.map((goal) => goal.id), travelGoal.id],
      },
    })),
  ];
  const registry = new ContentRegistry([{ id: 'm1starvation', version: '1.0.0', definitions }]);
  return createWorld({ seed, registry });
}
