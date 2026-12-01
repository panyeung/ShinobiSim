import { compareStableIds, formatSequenceId } from '../simulation/core/ids';
import { assertWorldInvariants } from '../simulation/core/invariants';
import { createM1Registry } from '../simulation/core/registry';
import { createWorld } from '../simulation/core/state';
import { MAX_EVENTS, type WorldEvent, type WorldState } from '../simulation/core/types';
import type { LegacyMigration } from './legacyM1';
import type { M0Archive } from './legacyM0';

type EventInput = WorldEvent extends infer Event
  ? Event extends { id: string; sequence: number }
    ? Omit<Event, 'id' | 'sequence'>
    : never
  : never;

/**
 * Direct M0→M2 conversion. It uses the frozen M0 validator's output and never
 * calls the retired live M0→M1 converter: the target roster is the current M2
 * starting roster from the M2 templates and the source seed.
 */
export function migrateM0ArchiveToM2(archive: M0Archive): LegacyMigration {
  const source = archive.state;
  const month = source.clock.monthIndex;
  const target = structuredClone(createWorld({ seed: source.seed, registry: createM1Registry() }));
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
  for (const character of [...target.characters].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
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

  const floor = target.eventSequence - target.events.length + 1;
  target.archiveFloorSequence = floor;
  target.legacyEventsUnavailable = floor - 1;
  assertWorldInvariants(target);
  return { state: target, archiveEvents: target.events, archiveFloorSequence: floor };
}

function append(target: WorldState, input: EventInput): void {
  target.eventSequence += 1;
  target.events.push({
    ...input,
    id: formatSequenceId('evt', target.eventSequence),
    sequence: target.eventSequence,
  } as WorldEvent);
  if (target.events.length > MAX_EVENTS) {
    target.events.shift();
    target.diagnostics.eventsDropped += 1;
  }
}
