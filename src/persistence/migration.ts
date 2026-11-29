import { assertWorldInvariants } from '../simulation/core/invariants';
import { createM1Registry } from '../simulation/core/registry';
import { createWorld } from '../simulation/core/state';
import { eventIdSchema, type WorldEvent, type WorldState } from '../simulation/core/types';
import { compareStableIds, formatSequenceId } from '../simulation/core/ids';
import type { M0Archive } from './legacyM0';

type EventInput = WorldEvent extends infer Event
  ? Event extends { id: string; sequence: number }
    ? Omit<Event, 'id' | 'sequence'>
    : never
  : never;

export function migrateM0Archive(archive: M0Archive): WorldState {
  const source = archive.state;
  const target = structuredClone(createWorld({ seed: source.seed, registry: createM1Registry() }));
  const month = source.clock.monthIndex;
  target.clock.monthIndex = month;
  target.tickCount = source.tickCount;
  target.revision = 0;
  target.commandLog = [];
  target.diagnostics.lastPulse = source.diagnostics.lastPulse;
  target.diagnostics.eventsDropped = source.diagnostics.eventsDropped;
  target.events = structuredClone(source.events) as WorldEvent[];
  target.eventSequence = source.eventSequence;
  target.rng.streams['world.pulse'] = source.rng.streams['world.pulse']!;
  target.migrationSource = {
    worldId: source.worldId,
    archiveChecksum: archive.checksum,
    engineVersion: source.engineVersion,
    schemaVersion: source.schemaVersion,
    contentManifestHash: source.content.hash,
  };
  for (const character of target.characters) {
    character.ageMonths = month - character.birthMonthIndex;
    character.lastDecision = null;
    character.recentDecisionIds = [];
  }
  for (const goal of target.goals) goal.createdMonthIndex = month;

  append(target, {
    eventFormatVersion: 1,
    monthIndex: month,
    type: 'world_migrated',
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    payload: {
      sourceWorldId: source.worldId,
      sourceChecksum: archive.checksum,
      sourceEngineVersion: source.engineVersion,
      sourceSchemaVersion: source.schemaVersion,
      targetEngineVersion: target.engineVersion,
      targetSchemaVersion: target.schemaVersion,
    },
  });
  for (const character of [...target.characters].sort((a, b) => compareStableIds(a.characterId, b.characterId))) {
    append(target, {
      eventFormatVersion: 1,
      monthIndex: month,
      type: 'character_initialized',
      participants: [character.characterId],
      causalRefs: [],
      visibility: 'objective',
      payload: { characterId: character.characterId, templateId: character.templateId },
    });
  }
  assertWorldInvariants(target);
  return target;
}

function append(target: WorldState, input: EventInput): void {
  target.eventSequence += 1;
  target.events.push({
    ...input,
    id: eventIdSchema.parse(formatSequenceId('evt', target.eventSequence)),
    sequence: target.eventSequence,
  } as WorldEvent);
  if (target.events.length > 1000) {
    target.events.shift();
    target.diagnostics.eventsDropped += 1;
  }
}
