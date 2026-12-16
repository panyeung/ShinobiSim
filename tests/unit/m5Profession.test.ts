import { describe, expect, it } from 'vitest';

import { hashCanonical } from '../../src/simulation/core/hash';
import { createM5ContentRegistry, m5Content } from '../../src/simulation/core/m5Content';
import { createM5WorldStateSchema } from '../../src/simulation/core/m5State';
import {
  M5_CONTROLLED_CHARACTER_TEMPLATE_ID,
  M5_PROFESSION_IDS,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { m5WorkerOperationSchema } from '../../src/workers/m5Protocol';

const REGISTRY = createM5ContentRegistry();
const SCHEMA = createM5WorldStateSchema();
const SEED = 'm5-profession-unit';
const defaultWorld = createM5World({ seed: SEED, registry: REGISTRY });
const controlledId = String(defaultWorld.politics.controlledCharacterId);

function resolveCharacter(state: M5WorldState, characterId: string): M5WorldState['characters'][number] {
  const character = state.characters.find((candidate) => String(candidate.characterId) === characterId);
  if (!character) throw new Error(`Missing character ${characterId}`);
  return character;
}

function initialEventFor(state: M5WorldState, characterId: string): M5ArchiveEvent {
  const event = state.events.find((candidate) => candidate.type === 'character_initialized'
    && (candidate.payload as unknown as { readonly characterId?: string }).characterId === characterId);
  if (!event) throw new Error(`Missing character_initialized event for ${characterId}`);
  return event;
}

function initializedPayload(event: M5ArchiveEvent): Record<string, unknown> {
  return event.payload as unknown as Record<string, unknown>;
}

function controlledProfession(state: M5WorldState): string | null {
  return resolveCharacter(state, controlledId).professionId;
}

describe('M5 starting profession selection', () => {
  it('accepts each of the four M5 professions on the controlled character only', () => {
    const content = m5Content(REGISTRY);
    const templateProfessionById = new Map(content.characterTemplates().map((template) => [
      template.templateId,
      template.professionId,
    ]));
    const defaultById = new Map(defaultWorld.characters.map((character) => [String(character.characterId), character]));
    const defaultEventsById = new Map(defaultWorld.events.map((event) => [event.id, event]));
    const defaultControlledEvent = initialEventFor(defaultWorld, controlledId);

    expect(M5_PROFESSION_IDS).toEqual([
      'shinobi-m5:profession-1',
      'shinobi-m5:profession-2',
      'shinobi-m5:profession-3',
      'shinobi-m5:profession-4',
    ]);
    expect(resolveCharacter(defaultWorld, controlledId).templateId).toBe(M5_CONTROLLED_CHARACTER_TEMPLATE_ID);
    expect(controlledProfession(defaultWorld)).toBeNull();
    expect(initializedPayload(defaultControlledEvent).professionId).toBeNull();
    expect(defaultWorld.characters.some((character) => character.professionId !== null)).toBe(true);

    for (const professionId of M5_PROFESSION_IDS) {
      const world = createM5World({ seed: SEED, registry: REGISTRY, professionId });
      expect(SCHEMA.safeParse(world).success).toBe(true);
      expect(world.worldId).toBe(defaultWorld.worldId);
      expect(world.content).toEqual(defaultWorld.content);
      expect(world.characters).toHaveLength(defaultWorld.characters.length);

      const controlled = resolveCharacter(world, controlledId);
      expect(controlled.templateId).toBe(M5_CONTROLLED_CHARACTER_TEMPLATE_ID);
      expect(controlled.professionId).toBe(professionId);
      const controlledEvent = initialEventFor(world, controlledId);
      expect(initializedPayload(controlledEvent).professionId).toBe(professionId);

      for (const character of world.characters) {
        const base = defaultById.get(String(character.characterId));
        if (!base) throw new Error(`Unexpected character ${String(character.characterId)}`);
        if (String(character.characterId) === controlledId) {
          expect({ ...character, professionId: base.professionId }).toEqual(base);
        } else {
          expect(character).toEqual(base);
        }
      }

      expect(world.events).toHaveLength(defaultWorld.events.length);
      for (const event of world.events) {
        const base = defaultEventsById.get(event.id);
        if (!base) throw new Error(`Unexpected event ${event.id}`);
        if (event.id === controlledEvent.id) {
          const payload = initializedPayload(event);
          const basePayload = initializedPayload(base);
          expect({ ...payload, professionId: basePayload.professionId }).toEqual(basePayload);
        } else {
          expect(event).toEqual(base);
        }
      }

      const holders = world.characters.filter((character) => character.templateId.startsWith('shinobi-m3:character-holder-'));
      expect(holders).toHaveLength(6);
      for (const holder of holders) {
        expect(holder.professionId).toBe(holder.templateId === M5_CONTROLLED_CHARACTER_TEMPLATE_ID ? professionId : null);
      }
      const named = world.characters.filter((character) => character.templateId.startsWith('shinobi-m5:character-'));
      expect(named).toHaveLength(66);
      for (const character of named) {
        expect(character.professionId).toBe(templateProfessionById.get(character.templateId));
        expect(character.professionId).not.toBeNull();
      }
    }
  });

  it('keeps default creation byte-identical when professionId is absent or null', () => {
    const explicitNull = createM5World({ seed: SEED, registry: REGISTRY, professionId: null });
    expect(hashCanonical(explicitNull)).toBe(hashCanonical(defaultWorld));
    expect(explicitNull).toEqual(defaultWorld);
    expect(controlledProfession(explicitNull)).toBeNull();
    expect(initializedPayload(initialEventFor(explicitNull, controlledId)).professionId).toBeNull();
  });

  it('rejects unknown and non-string professions before producing any world state', () => {
    const invalidValues: unknown[] = [
      'shinobi-m5:profession-0',
      'shinobi-m5:profession-5',
      'shinobi-m5:profession-9',
      'profession-1',
      '',
      ' shinobi-m5:profession-1',
      42,
      true,
      {},
      [],
    ];
    for (const invalid of invalidValues) {
      expect(() => createM5World({ seed: SEED, registry: REGISTRY, professionId: invalid as never }))
        .toThrow(/profession/i);
    }
  });

  it('accepts only the four profession ids, null or absent in the strict worker create schema', () => {
    for (const professionId of M5_PROFESSION_IDS) {
      expect(m5WorkerOperationSchema.safeParse({ type: 'create', seed: SEED, professionId }).success).toBe(true);
    }
    expect(m5WorkerOperationSchema.safeParse({ type: 'create', seed: SEED, professionId: null }).success).toBe(true);
    expect(m5WorkerOperationSchema.safeParse({ type: 'create', seed: SEED }).success).toBe(true);
    for (const invalid of ['shinobi-m5:profession-5', 42, true, {}, []]) {
      expect(m5WorkerOperationSchema.safeParse({ type: 'create', seed: SEED, professionId: invalid }).success).toBe(false);
    }
    expect(m5WorkerOperationSchema.safeParse({
      type: 'create',
      seed: SEED,
      professionId: M5_PROFESSION_IDS[0],
      extra: true,
    }).success).toBe(false);
  });
});
