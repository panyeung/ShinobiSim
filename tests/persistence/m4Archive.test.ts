import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM4WorldStateSchema, type M4WorldState } from '../../src/simulation/core/m4State';
import {
  M4_ENGINE_VERSION,
  M4_EVENT_BUDGET_CLASSES,
  M4_SCHEMA_VERSION,
  m4ArchiveEventSchema,
  type M4ArchiveEvent,
  type M4BudgetClass,
  type M4WorldUpgradedEvent,
} from '../../src/simulation/core/m4Types';
import { createM3World } from '../../src/simulation/core/state';
import { m3ArchiveEventSchema, type M3WorldState } from '../../src/simulation/core/types';
import { ArchiveError, MAX_ARCHIVE_BYTES, SAVE_FORMAT, SAVE_FORMAT_VERSION } from '../../src/persistence/archive';
import {
  M4_CONTENT_VERSION,
  M4_PORTABLE_HISTORY_FORMAT_VERSION,
  computeM4MigrationId,
  computeM4SourceHistoryDigest,
  createM4DurableHeaderV3,
  createM4PortableArchive,
  createM4PortableHistoryV3,
  m4DurableHeaderChecksum,
  m4PortableHistoryChecksum,
  parseM4PortableArchive,
  serializeM4PortableArchive,
  validateM4ArchiveState,
  validateM4DurableHeaderV3,
  validateM4PortableHistoryV3,
  type M4DurableHeaderV3,
  type M4PortableArchive,
  type M4PortableHistoryV3,
} from '../../src/persistence/m4Archive';

const HASH_ALGORITHM = 'canonical-json-sha256-v1' as const;
const OFFICE_PROVINCES: Record<string, string> = {
  'shinobi-m3:office-authority-s1': 'shinobi-m1:location-hidden-leaf',
  'shinobi-m3:office-authority-s2': 'shinobi-m1:location-river-crossing',
  'shinobi-m3:office-authority-s3': 'shinobi-m1:location-training-ground',
  'shinobi-m3:office-authority-s4': 'shinobi-m3:province-p4',
  'shinobi-m3:office-authority-s5': 'shinobi-m3:province-p5',
  'shinobi-m3:office-authority-s6': 'shinobi-m3:province-p6',
};
const M4_SCHEMA = createM4WorldStateSchema(OFFICE_PROVINCES);

type Fixture = {
  readonly m3: M3WorldState;
  readonly state: M4WorldState;
  readonly marker: M4WorldUpgradedEvent;
  readonly header: M4DurableHeaderV3;
  readonly history: M4PortableHistoryV3;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function replaceChecksum<T extends { checksum: string }>(value: T): Omit<T, 'checksum'> {
  const body: Record<string, unknown> = { ...value };
  delete body.checksum;
  return body as Omit<T, 'checksum'>;
}

function budgetCounts(events: readonly unknown[], monthIndex: number): Record<M4BudgetClass, number> {
  const counts = Object.fromEntries(M4_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0])) as Record<M4BudgetClass, number>;
  for (const event of events) {
    if (!isRecord(event) || event.monthIndex !== monthIndex) continue;
    const budgetClass = event.budgetClass;
    if (typeof budgetClass === 'string' && M4_EVENT_BUDGET_CLASSES.includes(budgetClass as M4BudgetClass)) {
      counts[budgetClass as M4BudgetClass] += 1;
    }
  }
  return counts;
}

function sealHistory(body: Record<string, unknown>): M4PortableHistoryV3 {
  return {
    ...body,
    checksum: m4PortableHistoryChecksum(body as unknown as Omit<M4PortableHistoryV3, 'checksum'>),
  } as M4PortableHistoryV3;
}

function createFixture(seed = 'm4-archive'): Fixture {
  const m3 = createM3World({ seed });
  const markerSequence = m3.eventSequence + 1;
  const sourceArchiveFloorSequence = m3.archiveFloorSequence;
  const sourceLegacyEventsUnavailable = sourceArchiveFloorSequence - 1;
  const sourceHistoryDigest = computeM4SourceHistoryDigest(
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    m3.events,
  );
  const targetOrigin = 'new' as const;
  const migrationId = computeM4MigrationId(
    m3.worldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    m3.content.hash,
  );
  const worldId = deriveStableId('world', canonicalJson([
    M4_ENGINE_VERSION, M4_SCHEMA_VERSION, m3.content.hash, m3.seed, targetOrigin,
  ]));
  const controllerId = deriveStableId(
    'player',
    `${M4_ENGINE_VERSION}|${worldId}|controller|${m3.seed}`,
  );
  const marker = m4ArchiveEventSchema.parse({
    eventFormatVersion: 4,
    id: formatSequenceId('evt', markerSequence),
    monthIndex: m3.clock.monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m3.worldId,
      sourceEngineVersion: '0.5.0',
      sourceSchemaVersion: 5,
      sourceArchiveFloorSequence,
      sourceLegacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M4_ENGINE_VERSION,
      targetSchemaVersion: M4_SCHEMA_VERSION,
      targetOrigin,
      targetContentVersion: M4_CONTENT_VERSION,
      targetContentHash: m3.content.hash,
      migrationId,
    },
  }) as M4WorldUpgradedEvent;
  const events = [...m3.events, marker];
  const currentMonthEvents = events.filter((event) => event.monthIndex === m3.clock.monthIndex);
  const state = M4_SCHEMA.parse({
    ...m3,
    schemaVersion: M4_SCHEMA_VERSION,
    engineVersion: M4_ENGINE_VERSION,
    worldId,
    controllerId,
    origin: targetOrigin,
    events,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    healthByCharacterId: Object.fromEntries(m3.characters.map((character) => [character.characterId, {
      characterId: character.characterId,
      vitality: character.status === 'living' ? 1_000 : 0,
      energy: character.status === 'living' ? 1_000 : 0,
      injuries: [],
      captivity: null,
      lastEscapeAttemptMonthIndex: null,
      lastCaptivityExitMonthIndex: null,
    }])),
    currentMonthEventCount: currentMonthEvents.length,
    currentMonthBirthCount: 0,
    currentMonthCommandExecutionIds: [],
    currentMonthCombatEncounterCount: 0,
  }) as M4WorldState;

  const history = createM4PortableHistoryV3({
    formatVersion: M4_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_ALGORITHM,
    sourceWorldId: marker.payload.sourceWorldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: state.events,
  });

  const header = createM4DurableHeaderV3({
    worldId: state.worldId,
    formatVersion: 3,
    engineVersion: M4_ENGINE_VERSION,
    schemaVersion: M4_SCHEMA_VERSION,
    hashAlgorithm: HASH_ALGORITHM,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as M4DurableHeaderV3['origin'],
    contentVersion: M4_CONTENT_VERSION,
    contentHash: state.content.hash,
    sourceWorldId: marker.payload.sourceWorldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    currentMonthIndex: state.clock.monthIndex,
    currentMonthEventCount: state.currentMonthEventCount,
    currentMonthBirthCount: state.currentMonthBirthCount,
    currentMonthCommandExecutionIds: [...state.currentMonthCommandExecutionIds],
    currentMonthCombatEncounterCount: state.currentMonthCombatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: budgetCounts(events, state.clock.monthIndex),
  });

  return { m3, state, marker, header, history };
}

function injuryEvent(
  sequence: number,
  monthIndex: number,
  characterId: string,
  commandExecutionId = `probe-${sequence}`,
): Record<string, unknown> {
  return m4ArchiveEventSchema.parse({
    eventFormatVersion: 4,
    id: formatSequenceId('evt', sequence),
    monthIndex,
    sequence,
    participants: [{ kind: 'character', id: characterId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'health_monthly',
    commandExecutionId,
    type: 'injury_recovered',
    payload: {
      characterId,
      changes: [{ area: 'head', remainingRecoveryMonths: 0 }],
    },
  });
}

describe('M4 durable header and portable history format 3', () => {
  it('[M4-PER-01] accepts a fresh M4 archive whose header, history and schema-6 state agree', () => {
    const { state, header, history } = createFixture();
    const validatedHeader = validateM4DurableHeaderV3(header);
    const validatedHistory = validateM4PortableHistoryV3(history, { header: validatedHeader });
    const validatedState = validateM4ArchiveState(state, validatedHistory, { officeProvinceById: OFFICE_PROVINCES }, validatedHeader);

    expect(validatedHeader.worldUpgradedSequence).toBe(history.worldUpgradedSequence);
    expect(validatedHistory.events.at(-1)?.type).toBe('world_upgraded');
    expect(validatedState.worldId).toBe(state.worldId);
    expect(validatedState.worldUpgradedSequence).toBe(history.worldUpgradedSequence);

    const archive = createM4PortableArchive(state, 1_700_000_000_000, history.events, {
      officeProvinceById: OFFICE_PROVINCES,
    });
    const parsed = parseM4PortableArchive(serializeM4PortableArchive(archive), {
      officeProvinceById: OFFICE_PROVINCES,
    });
    expect(parsed.state.worldId).toBe(state.worldId);
    expect(parsed.objectiveEvents).toHaveLength(history.events.length);
    expect(parsed.objectiveEvents.at(-1)?.type).toBe('world_upgraded');
    expect(parsed.history.checksum).toBe(history.checksum);
  });

  it('[M4-PER-02] accepts format-less, 1, 2 and 3 frozen M3 prefix variants', () => {
    const { m3, marker } = createFixture('m4-legacy-variants');
    const m3Event = m3.events[0]!;
    const prefix = [
      {
        id: formatSequenceId('evt', 1),
        monthIndex: 0,
        sequence: 1,
        type: 'month_advanced',
        payload: { year: 1, month: 1, pulse: 0 },
      },
      {
        eventFormatVersion: 1,
        id: formatSequenceId('evt', 2),
        monthIndex: 0,
        sequence: 2,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        type: 'month_advanced',
        payload: { year: 1, month: 1, pulse: 0 },
      },
      {
        eventFormatVersion: 2,
        id: formatSequenceId('evt', 3),
        monthIndex: 0,
        sequence: 3,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        type: 'character_born',
        payload: {
          characterId: 'character_aaaaaaaa',
          templateId: 'template-foundation',
          locationId: 'location-hidden-leaf',
        },
      },
      m3ArchiveEventSchema.parse({
        ...m3Event,
        id: formatSequenceId('evt', 4),
        sequence: 4,
      }),
    ];
    const markerSequence = prefix.length + 1;
    const sourceHistoryDigest = computeM4SourceHistoryDigest(1, 0, prefix);
    const migrationId = computeM4MigrationId(m3.worldId, 1, 0, sourceHistoryDigest, m3.content.hash);
    const legacyMarker = m4ArchiveEventSchema.parse({
      ...marker,
      id: formatSequenceId('evt', markerSequence),
      sequence: markerSequence,
      payload: {
        ...marker.payload,
        sourceWorldId: m3.worldId,
        sourceArchiveFloorSequence: 1,
        sourceLegacyEventsUnavailable: 0,
        sourceHistoryDigest,
        migrationId,
      },
    }) as M4WorldUpgradedEvent;
    const history = createM4PortableHistoryV3({
      formatVersion: M4_PORTABLE_HISTORY_FORMAT_VERSION,
      worldId: m3.worldId,
      hashAlgorithm: HASH_ALGORITHM,
      sourceWorldId: m3.worldId,
      sourceArchiveFloorSequence: 1,
      sourceLegacyEventsUnavailable: 0,
      sourceHistoryDigest,
      migrationId,
      worldUpgradedEventId: legacyMarker.id,
      worldUpgradedSequence: markerSequence,
      archiveFloorSequence: 1,
      headSequence: markerSequence,
      legacyEventsUnavailable: 0,
      contractFactsStartSequence: 1,
      events: [...prefix, legacyMarker] as M4ArchiveEvent[],
    });

    const validated = validateM4PortableHistoryV3(history);
    expect(validated.events.map((event) => 'eventFormatVersion' in event ? event.eventFormatVersion : 0))
      .toEqual([0, 1, 2, 3, 4]);
  });

  it('[M4-PER-03] rejects a missing world_upgraded marker at the pinned sequence', () => {
    const { state, history } = createFixture('m4-marker-missing');
    const body = replaceChecksum(history) as unknown as Record<string, unknown>;
    const events = [...history.events];
    events[history.worldUpgradedSequence - history.archiveFloorSequence] = injuryEvent(
      history.worldUpgradedSequence,
      state.clock.monthIndex,
      state.characters[0]!.characterId,
    ) as M4ArchiveEvent;
    const tampered = sealHistory({ ...body, events });

    expect(() => validateM4PortableHistoryV3(tampered)).toThrow(ArchiveError);
    expect(() => validateM4PortableHistoryV3(tampered)).toThrow(/world_upgraded|marker/i);
  });

  it('[M4-PER-04] rejects a duplicate world_upgraded marker after the pinned sequence', () => {
    const { state, history } = createFixture('m4-marker-duplicate');
    const body = replaceChecksum(history) as unknown as Record<string, unknown>;
    const duplicateSequence = history.headSequence + 1;
    const duplicate = m4ArchiveEventSchema.parse({
      ...state.events.find((event) => event.type === 'world_upgraded')!,
      id: formatSequenceId('evt', duplicateSequence),
      sequence: duplicateSequence,
    }) as M4ArchiveEvent;
    const tampered = sealHistory({
      ...body,
      headSequence: duplicateSequence,
      events: [...history.events, duplicate],
    });

    expect(() => validateM4PortableHistoryV3(tampered)).toThrow(/world_upgraded/);
  });

  it('[M4-PER-05] rejects a v4 event before the world_upgraded marker', () => {
    const { state, history } = createFixture('m4-marker-misordered');
    const body = replaceChecksum(history) as unknown as Record<string, unknown>;
    const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
    const events = [...history.events];
    events[markerIndex - 1] = injuryEvent(
      history.worldUpgradedSequence - 1,
      state.clock.monthIndex,
      state.characters[0]!.characterId,
    ) as M4ArchiveEvent;
    const tampered = sealHistory({ ...body, events });

    expect(() => validateM4PortableHistoryV3(tampered)).toThrow(/sequence|marker|v4/i);
  });

  it('[M4-PER-06] accepts a marker evicted from the rolling state window but present in full history', () => {
    const { state: baseState, history: baseHistory } = createFixture('m4-marker-evicted');
    const characterId = baseState.characters[0]!.characterId;
    const firstBulkSequence = baseState.eventSequence + 1;
    const bulk = Array.from({ length: 1_200 }, (_, index) => injuryEvent(
      firstBulkSequence + index,
      1,
      characterId,
      'bulk-command',
    ) as M4ArchiveEvent);
    const events = [...baseHistory.events, ...bulk];
    const headSequence = firstBulkSequence + bulk.length - 1;
    const state = M4_SCHEMA.parse({
      ...baseState,
      clock: { monthIndex: 1 },
      tickCount: 1,
      characters: baseState.characters.map((character) => ({
        ...character,
        ageMonths: 1 - character.birthMonthIndex,
      })),
      events: bulk,
      eventSequence: headSequence,
      diagnostics: {
        ...baseState.diagnostics,
        eventsDropped: headSequence - bulk.length,
      },
      currentMonthEventCount: bulk.length,
      currentMonthBirthCount: 0,
      currentMonthCommandExecutionIds: [...new Set(bulk.flatMap((event) =>
        'commandExecutionId' in event && typeof event.commandExecutionId === 'string'
          ? [event.commandExecutionId]
          : []))].sort(compareStableIds),
      currentMonthCombatEncounterCount: 0,
    }) as M4WorldState;
    const marker = baseHistory.events.find((event) => event.type === 'world_upgraded')! as M4WorldUpgradedEvent;
    const history = createM4PortableHistoryV3({
      formatVersion: M4_PORTABLE_HISTORY_FORMAT_VERSION,
      worldId: state.worldId,
      hashAlgorithm: HASH_ALGORITHM,
      sourceWorldId: marker.payload.sourceWorldId,
      sourceArchiveFloorSequence: marker.payload.sourceArchiveFloorSequence,
      sourceLegacyEventsUnavailable: marker.payload.sourceLegacyEventsUnavailable,
      sourceHistoryDigest: marker.payload.sourceHistoryDigest,
      migrationId: marker.payload.migrationId,
      worldUpgradedEventId: marker.id,
      worldUpgradedSequence: state.worldUpgradedSequence,
      archiveFloorSequence: state.archiveFloorSequence,
      headSequence: state.eventSequence,
      legacyEventsUnavailable: state.legacyEventsUnavailable,
      contractFactsStartSequence: state.contractFactsStartSequence,
      events,
    });
    const header = createM4DurableHeaderV3({
      worldId: state.worldId,
      formatVersion: 3,
      engineVersion: M4_ENGINE_VERSION,
      schemaVersion: M4_SCHEMA_VERSION,
      hashAlgorithm: HASH_ALGORITHM,
      seed: state.seed,
      revision: state.revision,
      origin: state.origin as M4DurableHeaderV3['origin'],
      contentVersion: M4_CONTENT_VERSION,
      contentHash: state.content.hash,
      sourceWorldId: marker.payload.sourceWorldId,
      sourceArchiveFloorSequence: marker.payload.sourceArchiveFloorSequence,
      sourceLegacyEventsUnavailable: marker.payload.sourceLegacyEventsUnavailable,
      sourceHistoryDigest: marker.payload.sourceHistoryDigest,
      migrationId: marker.payload.migrationId,
      worldUpgradedEventId: marker.id,
      worldUpgradedSequence: state.worldUpgradedSequence,
      archiveFloorSequence: state.archiveFloorSequence,
      headSequence: state.eventSequence,
      legacyEventsUnavailable: state.legacyEventsUnavailable,
      contractFactsStartSequence: state.contractFactsStartSequence,
      currentMonthIndex: state.clock.monthIndex,
      currentMonthEventCount: state.currentMonthEventCount,
      currentMonthBirthCount: state.currentMonthBirthCount,
      currentMonthCommandExecutionIds: [...state.currentMonthCommandExecutionIds],
      currentMonthCombatEncounterCount: state.currentMonthCombatEncounterCount as 0 | 1,
      currentMonthBudgetCounts: budgetCounts(events, state.clock.monthIndex),
    });

    expect(state.events.some((event) => event.type === 'world_upgraded')).toBe(false);
    expect(events.some((event) => event.type === 'world_upgraded')).toBe(true);
    const validated = validateM4PortableHistoryV3(history, { header });
    expect(validateM4ArchiveState(state, validated, { officeProvinceById: OFFICE_PROVINCES }, header))
      .toMatchObject({ worldId: state.worldId, eventSequence: state.eventSequence });
  }, 30_000);
});

describe('M4 checksum, metadata and version dispatch seams', () => {
  it('[M4-PER-07] rejects a tampered header checksum and a tampered history checksum', () => {
    const { header, history } = createFixture('m4-checksums');
    const badHeader = { ...header, checksum: `sha256:${'0'.repeat(64)}` } as M4DurableHeaderV3;
    const badHistory = { ...history, checksum: `sha256:${'0'.repeat(64)}` } as M4PortableHistoryV3;

    expect(() => validateM4DurableHeaderV3(badHeader)).toThrow(ArchiveError);
    expect(() => validateM4DurableHeaderV3(badHeader)).toThrow(/checksum/i);
    expect(() => validateM4PortableHistoryV3(badHistory)).toThrow(/checksum/i);
  });

  it('[M4-PER-08] rejects resealed header and source metadata mismatches', () => {
    const { header, history } = createFixture('m4-metadata');
    const headerBody = replaceChecksum(header);
    const mismatchedHeader = {
      ...headerBody,
      headSequence: header.headSequence + 1,
      checksum: m4DurableHeaderChecksum({ ...headerBody, headSequence: header.headSequence + 1 }),
    } as M4DurableHeaderV3;
    expect(() => validateM4PortableHistoryV3(history, { header: mismatchedHeader }))
      .toThrow(/head|history|metadata|match/i);

    const historyBody = replaceChecksum(history);
    const mismatchedHistory = sealHistory({
      ...historyBody,
      sourceHistoryDigest: 'f'.repeat(64),
    });
    expect(() => validateM4PortableHistoryV3(mismatchedHistory)).toThrow(/digest|source/i);
  });

  it('[M4-PER-09] dispatches portable outer format 1 by nested schema and history version', () => {
    const outer = (state: unknown, objectiveHistory: unknown, engineVersion = M4_ENGINE_VERSION) => JSON.stringify({
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      hashAlgorithm: HASH_ALGORITHM,
      engineVersion,
      contentManifestHash: `sha256:${'a'.repeat(64)}`,
      checksum: `sha256:${'b'.repeat(64)}`,
      exportedAtEpochMs: 0,
      state,
      objectiveHistory,
    });

    expect(() => parseM4PortableArchive(outer({ schemaVersion: 5 }, { formatVersion: 2 }), {
      officeProvinceById: OFFICE_PROVINCES,
    })).toThrow(/M3|frozen|history format 2/i);

    expect(() => parseM4PortableArchive(outer({ schemaVersion: 6 }, { formatVersion: 2 }), {
      officeProvinceById: OFFICE_PROVINCES,
    })).toThrow(/history format 3/i);

    expect(() => parseM4PortableArchive(outer({ schemaVersion: 6 }, { formatVersion: 3 }, '0.5.0'), {
      officeProvinceById: OFFICE_PROVINCES,
    })).toThrow(/engine/i);

    const wrongOuter = JSON.parse(outer({ schemaVersion: 6 }, { formatVersion: 3 })) as Record<string, unknown>;
    wrongOuter.formatVersion = 2;
    expect(() => parseM4PortableArchive(JSON.stringify(wrongOuter), {
      officeProvinceById: OFFICE_PROVINCES,
    })).toThrow(/format/i);
  });

  it('[M4-PER-10] refuses serialized portable archives above 8 MiB', () => {
    const oversized = {
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      hashAlgorithm: HASH_ALGORITHM,
      engineVersion: M4_ENGINE_VERSION,
      contentManifestHash: `sha256:${'a'.repeat(64)}`,
      checksum: `sha256:${'b'.repeat(64)}`,
      exportedAtEpochMs: 0,
      state: { payload: 'x'.repeat(MAX_ARCHIVE_BYTES) },
      objectiveHistory: {
        formatVersion: M4_PORTABLE_HISTORY_FORMAT_VERSION,
        worldId: 'world_000000000000',
        hashAlgorithm: HASH_ALGORITHM,
        sourceWorldId: 'world_000000000000',
        sourceArchiveFloorSequence: 1,
        sourceLegacyEventsUnavailable: 0,
        sourceHistoryDigest: 'a'.repeat(64),
        migrationId: 'b'.repeat(64),
        worldUpgradedEventId: formatSequenceId('evt', 1),
        worldUpgradedSequence: 1,
        archiveFloorSequence: 1,
        headSequence: 1,
        legacyEventsUnavailable: 0,
        contractFactsStartSequence: 1,
        events: [],
        checksum: `sha256:${'c'.repeat(64)}`,
      },
    } as unknown as M4PortableArchive;

    expect(() => serializeM4PortableArchive(oversized)).toThrow(ArchiveError);
    expect(() => serializeM4PortableArchive(oversized)).toThrow(/EXPORT_TOO_LARGE|8/);
  });

  it('[M4-PER-12] rejects unknown header and history fields and wrong frozen versions', () => {
    const { header, history } = createFixture('m4-strict-fields');
    expect(() => validateM4DurableHeaderV3({ ...header, extra: true })).toThrow(/format|invalid/i);
    expect(() => validateM4PortableHistoryV3({ ...history, extra: true })).toThrow(/format|invalid/i);
    expect(() => validateM4DurableHeaderV3({ ...header, formatVersion: 2 })).toThrow(/format|invalid/i);
    expect(() => validateM4PortableHistoryV3({ ...history, formatVersion: 2 })).toThrow(/format|invalid/i);
  });

  it('[M4-PER-11] generated gaps, marker drift and checksum drift are always rejected', () => {
    const { history } = createFixture('m4-generated');
    const body = replaceChecksum(history) as unknown as Record<string, unknown>;

    fc.assert(fc.property(fc.integer({ min: 0, max: history.events.length - 1 }), (gapIndex) => {
      const events = [...history.events];
      events.splice(gapIndex, 1);
      expect(() => validateM4PortableHistoryV3(sealHistory({ ...body, events }))).toThrow(ArchiveError);
    }), { numRuns: 12 });

    fc.assert(fc.property(fc.integer({ min: 1, max: 20 }), (drift) => {
      const markerSequence = history.worldUpgradedSequence + drift;
      expect(() => validateM4PortableHistoryV3(sealHistory({
        ...body,
        worldUpgradedSequence: markerSequence,
        worldUpgradedEventId: formatSequenceId('evt', markerSequence),
      }))).toThrow(ArchiveError);
    }), { numRuns: 12 });

    fc.assert(fc.property(
      fc.integer({ min: 0, max: 63 }),
      fc.integer({ min: 0, max: 15 }),
      (position, nibble) => {
        const original = history.sourceHistoryDigest;
        const replacement = nibble.toString(16);
        const next = replacement === original[position]
          ? (nibble === 15 ? '0' : (nibble + 1).toString(16))
          : replacement;
        const tamperedDigest = `${original.slice(0, position)}${next}${original.slice(position + 1)}`;
        const tampered = sealHistory({ ...body, sourceHistoryDigest: tamperedDigest });
        expect(() => validateM4PortableHistoryV3(tampered)).toThrow(ArchiveError);
      },
    ), { numRuns: 12 });
  });
});
