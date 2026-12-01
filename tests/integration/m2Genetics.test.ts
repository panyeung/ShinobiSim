import { describe, expect, it } from 'vitest';

import { executeCommand } from '../../src/simulation/core/engine';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { ContentRegistry, type ContentPack } from '../../src/simulation/core/registry';
import { M2_RULES_BASELINE } from '../../src/simulation/core/m2Rules';
import { createWorld } from '../../src/simulation/core/state';
import { RngStreams } from '../../src/simulation/core/rng';
import type { WorldState } from '../../src/simulation/core/types';
import { M1_TEST_LOCATIONS, M1_TEST_PACK } from '../fixtures/m1Content';

type Traits = NonNullable<WorldState['characters'][number]['heritableTraits']>;

const childRanges: Record<string, [number, number]> = {
  aptitudeBP: [8000, 12000],
  strength: [3000, 7000],
  agility: [2000, 8000],
};

function geneticsWorld(seed: string): WorldState {
  const pack: ContentPack = {
    ...M1_TEST_PACK,
    definitions: M1_TEST_PACK.definitions.map((definition) => {
      if (definition.kind !== 'character_template') return definition;
      const base = definition.data as Record<string, unknown>;
      const childTemplate = definition.id === 'm1test:character-alpha';
      return {
        ...definition,
        data: {
          ...base,
          initialLocationIds: M1_TEST_LOCATIONS.map((location) => `m1test:location-${location}`),
          aptitudeRangeBP: childTemplate ? childRanges.aptitudeBP : [5000, 15000],
          attributeRanges: childTemplate
            ? { strength: childRanges.strength, agility: childRanges.agility }
            : { strength: [0, 10000], agility: [0, 10000] },
        },
      };
    }),
  };
  return createWorld({ seed, registry: new ContentRegistry([pack]) });
}

function setTraits(character: WorldState['characters'][number], traits: Traits): void {
  character.heritableTraits = traits;
  character.aptitudeBP = Math.floor((traits.aptitudeBP[0] + traits.aptitudeBP[1]) / 2);
  character.attributes = {
    strength: Math.floor((traits.strength[0] + traits.strength[1]) / 2),
    agility: Math.floor((traits.agility[0] + traits.agility[1]) / 2),
  };
}

function expectedChildTraits(state: WorldState, commandId: string, parentIds: readonly string[]): {
  traits: Traits;
  streamState: string;
  mutations: Array<{ traitId: string; slot: number; delta: number; before: number; after: number }>;
} {
  const childId = deriveStableId('character', `${state.worldId}|birth|${commandId}`);
  const streamName = `character.genetics.${childId}`;
  const rng = RngStreams.fromSnapshot(state.rng);
  const parents = parentIds
    .map((id) => state.characters.find((character) => character.characterId === id)!)
    .sort((left, right) => compareStableIds(left.characterId, right.characterId));
  const result: Record<string, [number, number]> = {};
  const mutations: Array<{ traitId: string; slot: number; delta: number; before: number; after: number }> = [];

  for (const traitId of Object.keys(childRanges).sort(compareStableIds)) {
    const [minimum, maximum] = childRanges[traitId]!;
    const alleles: [number, number] = [0, 0];
    if (parents.length === 0) {
      for (let slot = 0; slot < 2; slot += 1) {
        alleles[slot] = rng.nextInt(streamName, maximum - minimum + 1) + minimum;
      }
    } else if (parents.length === 1) {
      const inherited = parents[0]!.heritableTraits[traitId];
      const value = inherited
        ? Math.max(minimum, Math.min(maximum, inherited[rng.nextInt(streamName, 2)]!))
        : rng.nextInt(streamName, maximum - minimum + 1) + minimum;
      alleles[0] = value;
      alleles[1] = value;
    } else {
      for (let slot = 0; slot < 2; slot += 1) {
        const inherited = parents[slot]!.heritableTraits[traitId];
        alleles[slot] = inherited
          ? Math.max(minimum, Math.min(maximum, inherited[rng.nextInt(streamName, 2)]!))
          : rng.nextInt(streamName, maximum - minimum + 1) + minimum;
      }
    }
    const mutationRoll = rng.nextInt(streamName, M2_RULES_BASELINE.mutationDenominator);
    if (mutationRoll < M2_RULES_BASELINE.mutationNumerator) {
      const slot = rng.nextInt(streamName, 2);
      const delta = rng.nextInt(
        streamName,
        M2_RULES_BASELINE.mutationDeltaMax - M2_RULES_BASELINE.mutationDeltaMin + 1,
      ) + M2_RULES_BASELINE.mutationDeltaMin;
      const before = alleles[slot];
      alleles[slot] = Math.max(minimum, Math.min(maximum, alleles[slot] + delta));
      mutations.push({ traitId, slot, delta, before, after: alleles[slot] });
    }
    result[traitId] = alleles;
  }
  return { traits: result as Traits, streamState: rng.snapshot().streams[streamName]!, mutations };
}

function birth(state: WorldState, commandId: string, biologicalParentIds: string[]) {
  return executeCommand(state, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'create_birth',
    payload: {
      templateId: 'm1test:character-alpha',
      locationId: 'm1test:location-home',
      biologicalParentIds,
      socialParentIds: [],
    },
  });
}

describe('M2 inherited traits', () => {
  it('[M2-GEN-01] initializes the starting roster from phenotype without genetic draws', () => {
    const state = geneticsWorld('m2-genetics-initial-roster');
    expect(state.characters.every((character) =>
      Object.values(character.heritableTraits).every(([allele0, allele1]) => allele0 === allele1),
    )).toBe(true);
    expect(Object.keys(state.rng.streams).some((stream) => stream.startsWith('character.genetics.'))).toBe(false);
  });

  it('[M2-GEN-01] inherits bounded alleles in sorted parent order using the per-child stream', () => {
    const state = geneticsWorld('m2-genetics-transmission');
    const [firstParent, secondParent] = state.characters;
    if (!firstParent || !secondParent) throw new Error('genetics fixture requires two parents');
    firstParent.locationId = secondParent.locationId = 'm1test:location-home';
    setTraits(firstParent, { aptitudeBP: [8500, 11000], strength: [3200, 6400], agility: [2200, 7600] });
    setTraits(secondParent, { aptitudeBP: [5000, 15000], strength: [0, 10000], agility: [0, 10000] });
    const parentIds = [firstParent.characterId, secondParent.characterId].sort(compareStableIds);
    const commandId = 'm2-genetics-transmission-birth';
    const expected = expectedChildTraits(state, commandId, parentIds);

    const forward = birth(state, commandId, parentIds);
    const reverse = birth(structuredClone(state), commandId, [...parentIds].reverse());

    expect(forward.result.status).toBe('applied');
    expect(reverse.result.status).toBe('applied');
    expect(expected.traits).toEqual({
      agility: [2200, 8000],
      aptitudeBP: [8500, 8000],
      strength: [6400, 7000],
    });
    const child = forward.state.characters.at(-1)!;
    const reversedChild = reverse.state.characters.at(-1)!;
    expect(child.heritableTraits).toEqual(expected.traits);
    expect(reversedChild.heritableTraits).toEqual(expected.traits);
    expect(forward.state.rng.streams[`character.genetics.${child.characterId}`]).toBe(expected.streamState);
    expect(child.aptitudeBP).toBe(Math.floor((expected.traits.aptitudeBP[0] + expected.traits.aptitudeBP[1]) / 2));
    expect(child.attributes).toEqual({
      agility: Math.floor((expected.traits.agility[0] + expected.traits.agility[1]) / 2),
      strength: Math.floor((expected.traits.strength[0] + expected.traits.strength[1]) / 2),
    });
    expect(Object.values(child.skills).every((skill) => skill.xp === 0)).toBe(true);
    expect(child.lastDecision).toBeNull();
    expect(child.recentDecisionIds).toEqual([]);
    expect(forward.state.rng.streams).toEqual(reverse.state.rng.streams);
  });

  it('[M2-GEN-01/02] one biological parent supplies both inherited slots without a second parent draw', () => {
    const state = geneticsWorld('m2-genetics-one-parent');
    const parent = state.characters[0]!;
    parent.locationId = 'm1test:location-home';
    setTraits(parent, { aptitudeBP: [8500, 11000], strength: [3200, 6400], agility: [2200, 7600] });
    const commandId = 'm2-genetics-one-parent-birth';
    const expected = expectedChildTraits(state, commandId, [parent.characterId]);

    const outcome = birth(state, commandId, [parent.characterId]);

    expect(outcome.result.status).toBe('applied');
    const child = outcome.state.characters.at(-1)!;
    expect(child.heritableTraits).toEqual(expected.traits);
    expect(outcome.state.rng.streams[`character.genetics.${child.characterId}`]).toBe(expected.streamState);
  });

  it('[M2-GEN-01/02] falls back to one child-range draw when a parent lacks a trait', () => {
    const state = geneticsWorld('m2-genetics-parent-trait-fallback');
    const [firstParent, secondParent] = state.characters;
    if (!firstParent || !secondParent) throw new Error('genetics fixture requires two parents');
    firstParent.locationId = secondParent.locationId = 'm1test:location-home';
    setTraits(firstParent, { aptitudeBP: [8500, 11000], strength: [3200, 6400], agility: [2200, 7600] });
    setTraits(secondParent, { aptitudeBP: [5000, 15000], strength: [0, 10000], agility: [0, 10000] });
    delete secondParent.heritableTraits.agility;
    delete secondParent.attributes.agility;
    const parentIds = [firstParent.characterId, secondParent.characterId].sort(compareStableIds);
    const commandId = 'm2-genetics-parent-trait-fallback-birth';
    const expected = expectedChildTraits(state, commandId, parentIds);

    const outcome = birth(state, commandId, parentIds);

    expect(outcome.result.status).toBe('applied');
    const child = outcome.state.characters.at(-1)!;
    expect(child.heritableTraits).toEqual(expected.traits);
    expect(outcome.state.rng.streams[`character.genetics.${child.characterId}`]).toBe(expected.streamState);
  });

  it('[M2-GEN-01/02] parentless birth draws each allele within the child range and applies seeded mutation', () => {
    let state: WorldState | undefined;
    let commandId = '';
    let expected: ReturnType<typeof expectedChildTraits> | undefined;
    for (let attempt = 0; attempt < 2048 && !expected?.mutations.length; attempt += 1) {
      state = geneticsWorld(`m2-genetics-zero-parent-${attempt}`);
      commandId = `m2-genetics-zero-parent-birth-${attempt}`;
      expected = expectedChildTraits(state, commandId, []);
    }
    expect(state).toBeDefined();
    expect(expected?.mutations.length).toBeGreaterThan(0);
    if (!state || !expected) return;

    const outcome = birth(state, commandId, []);

    expect(outcome.result.status).toBe('applied');
    const child = outcome.state.characters.at(-1)!;
    expect(child.heritableTraits).toEqual(expected.traits);
    expect(outcome.state.rng.streams[`character.genetics.${child.characterId}`]).toBe(expected.streamState);
    for (const mutation of expected.mutations) {
      expect(Math.abs(mutation.delta)).toBeLessThanOrEqual(100);
      expect(mutation.after).toBeGreaterThanOrEqual(childRanges[mutation.traitId]![0]);
      expect(mutation.after).toBeLessThanOrEqual(childRanges[mutation.traitId]![1]);
    }
  });
});
