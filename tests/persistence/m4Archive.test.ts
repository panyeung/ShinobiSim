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
import {
  M3_ENGINE_VERSION,
  M3_SCHEMA_VERSION,
  m3ArchiveEventSchema,
  type M3WorldState,
} from '../../src/simulation/core/types';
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

function createFixture(
  seed = 'm4-archive',
  options: { readonly sourceFloorSequence?: number } = {},
): Fixture {
  const m3Base = createM3World({ seed });
  const targetFloorSequence = options.sourceFloorSequence ?? m3Base.archiveFloorSequence;
  if (targetFloorSequence > m3Base.eventSequence) {
    throw new RangeError('Source archive floor cannot follow the source event head');
  }
  let m3 = m3Base;
  if (targetFloorSequence > m3Base.archiveFloorSequence) {
    // A compacted source needs a migrated origin: a new-world origin requires
    // contract facts to start at sequence 1, which a floor gap rules out.
    const sourceOrigin = `migrated:${'a'.repeat(64)}` as const;
    const sourceWorldId = deriveStableId('world', canonicalJson([
      M3_ENGINE_VERSION,
      M3_SCHEMA_VERSION,
      m3Base.content.hash,
      m3Base.seed,
      sourceOrigin,
    ]));
    const sourceControllerId = deriveStableId(
      'player',
      `${M3_ENGINE_VERSION}|${sourceWorldId}|controller|${m3Base.seed}`,
    );
    const sourceEvents = m3Base.events.filter(
      (event) => event.sequence >= targetFloorSequence,
    );
    m3 = {
      ...m3Base,
      worldId: sourceWorldId,
      controllerId: sourceControllerId,
      origin: sourceOrigin,
      archiveFloorSequence: targetFloorSequence,
      legacyEventsUnavailable: targetFloorSequence - 1,
      contractFactsStartSequence: Math.max(
        m3Base.contractFactsStartSequence,
        targetFloorSequence,
      ),
      events: sourceEvents,
      diagnostics: {
        ...m3Base.diagnostics,
        eventsDropped: m3Base.eventSequence - sourceEvents.length,
      },
    } as M3WorldState;
  }
  const markerSequence = m3.eventSequence + 1;
  const sourceArchiveFloorSequence = m3.archiveFloorSequence;
  const sourceLegacyEventsUnavailable = sourceArchiveFloorSequence - 1;
  const sourceHistoryDigest = computeM4SourceHistoryDigest(
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    m3.events,
  );
  const migrationId = computeM4MigrationId(
    m3.worldId,
    sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable,
    sourceHistoryDigest,
    m3.content.hash,
  );
  const targetOrigin = targetFloorSequence > m3Base.archiveFloorSequence
    ? (`migrated:${migrationId}` as const)
    : ('new' as const);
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
  const targetEvents = events.filter((event) => event.sequence >= targetFloorSequence);
  const currentMonthEvents = targetEvents.filter((event) => event.monthIndex === m3.clock.monthIndex);
  const state = M4_SCHEMA.parse({
    ...m3,
    schemaVersion: M4_SCHEMA_VERSION,
    engineVersion: M4_ENGINE_VERSION,
    worldId,
    controllerId,
    origin: targetOrigin,
    archiveFloorSequence: targetFloorSequence,
    legacyEventsUnavailable: targetFloorSequence - 1,
    contractFactsStartSequence: Math.max(m3.contractFactsStartSequence, targetFloorSequence),
    events: targetEvents,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: {
      ...m3.diagnostics,
      eventsDropped: markerSequence - targetEvents.length,
    },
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

function codeOf(action: () => unknown): string | undefined {
  try {
    action();
    return undefined;
  } catch (error) {
    return error instanceof ArchiveError ? error.code : undefined;
  }
}

type MonthFixture = {
  readonly state: M4WorldState;
  readonly events: M4ArchiveEvent[];
  readonly historyBody: Omit<M4PortableHistoryV3, 'checksum'>;
  readonly headerBody: Omit<M4DurableHeaderV3, 'checksum'>;
};

function makeMonthFixture(
  base: Fixture,
  monthIndex: number,
  drafts: readonly Record<string, unknown>[],
  healthOverrides: Readonly<Record<string, Record<string, unknown>>> = {},
  options: { readonly omitAdvance?: boolean } = {},
): MonthFixture {
  let sequence = base.state.eventSequence;
  const priorMonthDrafts: Record<string, unknown>[] = [];
  for (let priorMonth = base.marker.monthIndex + 1; priorMonth < monthIndex; priorMonth += 1) {
    const executionId = `fixture-advance-${priorMonth}`;
    priorMonthDrafts.push({ ...monthAdvancedDraft(priorMonth, executionId), monthIndex: priorMonth });
    for (let settlement = 1; settlement <= 6; settlement += 1) {
      priorMonthDrafts.push({
        ...settlementDraft(`shinobi-m3:settlement-s${settlement}`),
        commandExecutionId: executionId,
        monthIndex: priorMonth,
      });
    }
  }
  const monthDrafts = [...drafts];
  if (monthIndex > base.marker.monthIndex) {
    if (!options.omitAdvance && !monthDrafts.some((draft) => draft.type === 'month_advanced')) {
      monthDrafts.unshift(monthAdvancedDraft(monthIndex));
    }
    if (!monthDrafts.some((draft) => draft.budgetClass === 'economy_monthly')) {
      monthDrafts.push(...Array.from({ length: 6 }, (_, index) =>
        settlementDraft(`shinobi-m3:settlement-s${index + 1}`)));
    }
  }
  const orderedDrafts = [...priorMonthDrafts, ...monthDrafts]
    .map((draft, index) => ({ draft, index, eventMonth: typeof draft.monthIndex === 'number' ? draft.monthIndex : monthIndex }))
    .sort((left, right) => left.eventMonth - right.eventMonth || left.index - right.index)
    .map(({ draft }) => draft);
  const added = orderedDrafts.map((draft) => {
    sequence += 1;
    return m4ArchiveEventSchema.parse({
      eventFormatVersion: 4,
      id: formatSequenceId('evt', sequence),
      monthIndex,
      sequence,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      commandExecutionId: null,
      ...draft,
    }) as M4ArchiveEvent;
  });
  const events = [...base.history.events, ...added];
  const headSequence = sequence;
  const retained = events.slice(Math.max(0, events.length - 1_200));
  const monthEvents = events.filter((event) => event.monthIndex === monthIndex);
  const healthByCharacterId = Object.fromEntries(base.state.characters.map((character) => {
    const baseline = base.state.healthByCharacterId[character.characterId]!;
    return [character.characterId, {
      ...baseline,
      ...(healthOverrides[character.characterId] ?? {}),
      characterId: character.characterId,
    }];
  }));
  const state = M4_SCHEMA.parse({
    ...base.state,
    clock: { monthIndex },
    tickCount: monthIndex,
    characters: base.state.characters.map((character) => ({
      ...character,
      ageMonths: monthIndex - character.birthMonthIndex,
    })),
    economy: {
      ...base.state.economy,
      ledgerCheckpoint: {
        ...base.state.economy.ledgerCheckpoint,
        throughMonthIndex: monthIndex >= 2 ? monthIndex - 2 : null,
      },
    },
    events: retained,
    eventSequence: headSequence,
    diagnostics: {
      ...base.state.diagnostics,
      eventsDropped: base.state.diagnostics.eventsDropped + events.length - retained.length,
    },
    currentMonthEventCount: monthEvents.length,
    currentMonthBirthCount: monthEvents.filter((event) => event.type === 'character_born').length,
    currentMonthCommandExecutionIds: [...new Set(monthEvents.flatMap((event) =>
      'commandExecutionId' in event && typeof event.commandExecutionId === 'string'
        ? [event.commandExecutionId]
        : []))].sort(compareStableIds),
    currentMonthCombatEncounterCount: monthEvents.filter(
      (event) => event.type === 'combat_encounter_started',
    ).length,
    healthByCharacterId,
  }) as M4WorldState;

  return {
    state,
    events,
    historyBody: {
      ...replaceChecksum(base.history),
      headSequence,
      events,
    },
    headerBody: {
      ...replaceChecksum(base.header),
      currentMonthIndex: monthIndex,
      headSequence,
      currentMonthEventCount: state.currentMonthEventCount,
      currentMonthBirthCount: state.currentMonthBirthCount,
      currentMonthCommandExecutionIds: [...state.currentMonthCommandExecutionIds],
      currentMonthCombatEncounterCount: state.currentMonthCombatEncounterCount as 0 | 1,
      currentMonthBudgetCounts: budgetCounts(events, monthIndex),
    },
  };
}

function sortedCharacterIds(fixture: Fixture): string[] {
  return fixture.state.characters.map((character) => character.characterId as string).sort(compareStableIds);
}

const INJURY_RECOVERY_BY_LEVEL = [0, 2, 4, 8] as const;

function injuryDraft(
  characterId: string,
  area: 'head' | 'torso' | 'arm' | 'leg' = 'head',
  level: 1 | 2 | 3 = 1,
): Record<string, unknown> {
  return {
    type: 'combat_injury_applied',
    budgetClass: 'combat',
    commandExecutionId: 'combat-command',
    participants: [{ kind: 'character', id: characterId }],
    payload: {
      encounterId: 'encounter_000000000001',
      characterId,
      area,
      level,
      recoveryMonths: INJURY_RECOVERY_BY_LEVEL[level],
      cumulativeDamage: level === 1 ? 250 : level === 2 ? 500 : 750,
    },
  };
}

function captureDraft(
  captorCharacterId: string,
  captiveCharacterId: string,
  monthIndex: number,
): Record<string, unknown> {
  const [first, second] = [captorCharacterId, captiveCharacterId].sort(compareStableIds);
  return {
    type: 'combat_capture_created',
    budgetClass: 'combat',
    commandExecutionId: 'combat-command',
    participants: [
      { kind: 'character', id: first },
      { kind: 'character', id: second },
      { kind: 'province', id: 'shinobi-m1:location-hidden-leaf' },
    ],
    payload: {
      encounterId: 'encounter_000000000001',
      provinceId: 'shinobi-m1:location-hidden-leaf',
      captorCharacterId,
      captiveCharacterId,
      capturedMonthIndex: monthIndex,
    },
  };
}

function escapeDraft(
  captorCharacterId: string,
  captiveCharacterId: string,
  monthIndex: number,
  succeeded: boolean,
): Record<string, unknown> {
  const [first, second] = [captorCharacterId, captiveCharacterId].sort(compareStableIds);
  return {
    type: succeeded ? 'captive_escape_succeeded' : 'captive_escape_failed',
    monthIndex,
    budgetClass: 'captivity',
    commandExecutionId: 'captivity-command',
    participants: [
      { kind: 'character', id: first },
      { kind: 'character', id: second },
    ],
    payload: {
      captiveCharacterId,
      captorCharacterId,
      attemptKind: 'npc',
      chanceBP: succeeded ? 10_000 : 500,
      rollBP: succeeded ? null : 500,
      attemptMonthIndex: monthIndex,
    },
  };
}

function releaseDraft(
  captorCharacterId: string,
  captiveCharacterId: string,
  monthIndex: number,
): Record<string, unknown> {
  const [first, second] = [captorCharacterId, captiveCharacterId].sort(compareStableIds);
  return {
    type: 'captive_released',
    monthIndex,
    budgetClass: 'captivity',
    commandExecutionId: 'captivity-command',
    participants: [
      { kind: 'character', id: first },
      { kind: 'character', id: second },
    ],
    payload: {
      captiveCharacterId,
      captorCharacterId,
      reason: 'authorized_command',
      releaseMonthIndex: monthIndex,
    },
  };
}

function strikeDraft(
  actorId: string,
  targetId: string,
  damage: number,
  energyAfter: number,
): Record<string, unknown> {
  const [first, second] = [actorId, targetId].sort(compareStableIds);
  return {
    type: 'combat_round_resolved',
    budgetClass: 'combat',
    commandExecutionId: 'combat-command',
    participants: [
      { kind: 'character', id: first },
      { kind: 'character', id: second },
    ],
    payload: {
      encounterId: 'encounter_000000000001',
      roundIndex: 1,
      actions: [{
        actorId,
        targetId,
        actionId: 'strike',
        techniqueId: 'technique-test',
        hit: true,
        damage,
        energyAfter,
        targetVitalityAfter: null,
        distanceAfter: null,
      }],
    },
  };
}

function recoveryDraft(characterId: string, area = 'head'): Record<string, unknown> {
  return {
    type: 'injury_recovered',
    budgetClass: 'health_monthly',
    commandExecutionId: 'advance-command',
    participants: [{ kind: 'character', id: characterId }],
    payload: {
      characterId,
      changes: [{ area, remainingRecoveryMonths: 0 }],
    },
  };
}

function settlementDraft(settlementId = 'shinobi-m3:settlement-s1'): Record<string, unknown> {
  return {
    type: 'settlement_month_settled',
    budgetClass: 'economy_monthly',
    commandExecutionId: 'advance-command',
    participants: [],
    payload: {
      settlementId,
      resources: [
        { resourceId: 'shinobi-m3:resource-currency', produced: 0, requested: 0, consumed: 0, shortfall: 0, balanceAfter: 0 },
        { resourceId: 'shinobi-m3:resource-food', produced: 0, requested: 0, consumed: 0, shortfall: 0, balanceAfter: 0 },
        { resourceId: 'shinobi-m3:resource-materials', produced: 0, requested: 0, consumed: 0, shortfall: 0, balanceAfter: 0 },
      ],
    },
  };
}

function monthAdvancedDraft(monthIndex = 1, commandExecutionId = 'advance-command'): Record<string, unknown> {
  return {
    type: 'month_advanced',
    budgetClass: 'inherited_pipeline',
    commandExecutionId,
    payload: { year: Math.floor(monthIndex / 12) + 1, month: (monthIndex % 12) + 1, pulse: 0 },
  };
}

function publicInitializationDraft(characterId: string, commandExecutionId = 'public-command'): Record<string, unknown> {
  return {
    type: 'character_initialized',
    budgetClass: 'public_command',
    commandExecutionId,
    participants: [],
    payload: {
      characterId,
      templateId: 'template-foundation',
      clanId: null,
      officeMembershipOfficeIds: [],
    },
  };
}

function forgeHeader(body: Omit<M4DurableHeaderV3, 'checksum'>): M4DurableHeaderV3 {
  return { ...body, checksum: m4DurableHeaderChecksum(body) } as M4DurableHeaderV3;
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
    const { state: baseState, history: baseHistory, header: baseHeader } = createFixture('m4-marker-evicted');
    const characterId = baseState.characters[0]!.characterId;
    const finalMonth = 19;
    const bulk: M4ArchiveEvent[] = [];
    let sequence = baseState.eventSequence;
    for (let month = 1; month <= finalMonth; month += 1) {
      const monthlyExecutionId = `bulk-advance-${month}`;
      const append = (draft: Record<string, unknown>) => {
        sequence += 1;
        bulk.push(m4ArchiveEventSchema.parse({
          eventFormatVersion: 4,
          id: formatSequenceId('evt', sequence),
          monthIndex: month,
          sequence,
          participants: [],
          causalRefs: [],
          visibility: 'objective',
          ...draft,
        }) as M4ArchiveEvent);
      };
      append(monthAdvancedDraft(month, monthlyExecutionId));
      for (let settlement = 1; settlement <= 6; settlement += 1) {
        append({ ...settlementDraft(`shinobi-m3:settlement-s${settlement}`), commandExecutionId: monthlyExecutionId });
      }
      const monthCount = month < finalMonth ? 64 : 48;
      for (let index = 0; index < monthCount; index += 1) {
        sequence += 1;
        bulk.push(injuryEvent(sequence, month, characterId, monthlyExecutionId) as M4ArchiveEvent);
      }
    }
    const sourceEvents = [...baseHistory.events, ...bulk];
    const events = sourceEvents.map((event, index) => {
      if (!('eventFormatVersion' in event) || event.eventFormatVersion !== 4 || event.type === 'world_upgraded') {
        return event;
      }
      const referenceCount = index % 64 === 0 ? 64 : 4;
      return m4ArchiveEventSchema.parse({
        ...event,
        causalRefs: sourceEvents.slice(Math.max(0, index - referenceCount), index)
          .map((prior) => prior.id)
          .sort(compareStableIds),
      }) as M4ArchiveEvent;
    });
    const retained = events.slice(events.length - 1_200);
    const state = M4_SCHEMA.parse({
      ...baseState,
      clock: { monthIndex: finalMonth },
      tickCount: finalMonth,
      characters: baseState.characters.map((character) => ({
        ...character,
        ageMonths: finalMonth - character.birthMonthIndex,
      })),
      economy: {
        ...baseState.economy,
        ledgerCheckpoint: {
          ...baseState.economy.ledgerCheckpoint,
          throughMonthIndex: finalMonth - 2,
        },
      },
      events: retained,
      eventSequence: sequence,
      diagnostics: {
        ...baseState.diagnostics,
        eventsDropped: sequence - retained.length,
      },
      currentMonthEventCount: retained.filter((event) => event.monthIndex === finalMonth).length,
      currentMonthBirthCount: 0,
      currentMonthCommandExecutionIds: [`bulk-advance-${finalMonth}`],
      currentMonthCombatEncounterCount: 0,
    }) as M4WorldState;
    const history = createM4PortableHistoryV3({
      ...replaceChecksum(baseHistory),
      headSequence: sequence,
      events,
    });
    const header = createM4DurableHeaderV3({
      ...replaceChecksum(baseHeader),
      currentMonthIndex: finalMonth,
      headSequence: sequence,
      currentMonthEventCount: state.currentMonthEventCount,
      currentMonthBirthCount: 0,
      currentMonthCommandExecutionIds: [`bulk-advance-${finalMonth}`],
      currentMonthCombatEncounterCount: 0,
      currentMonthBudgetCounts: budgetCounts(events, finalMonth),
    });

    expect(state.events.some((event) => event.type === 'world_upgraded')).toBe(false);
    expect(events.some((event) => event.type === 'world_upgraded')).toBe(true);
    const validated = validateM4PortableHistoryV3(history, { header });
    expect(validateM4ArchiveState(state, validated, { officeProvinceById: OFFICE_PROVINCES }, header))
      .toMatchObject({ worldId: state.worldId, eventSequence: state.eventSequence });

    const currencyAccounts = state.economy.accounts.filter((account) =>
      account.kind === 'settlement' && account.resourceId === 'shinobi-m3:resource-currency');
    expect(currencyAccounts.length).toBeGreaterThanOrEqual(2);
    const [firstAccount, secondAccount] = currencyAccounts as [typeof currencyAccounts[number], typeof currencyAccounts[number]];
    const ledger = Array.from({ length: 936 }, (_, index) => {
      const monthIndex = index < 468 ? 18 : 19;
      const monthOffset = index % 468;
      const isCredit = monthOffset % 2 === 0;
      const pairIndex = Math.floor(monthOffset / 2);
      const forward = pairIndex % 2 === 0;
      const accountId = isCredit === forward ? firstAccount!.accountId : secondAccount!.accountId;
      return {
        entryId: formatSequenceId('ledger', index + 1),
        monthIndex,
        accountId,
        resourceId: 'shinobi-m3:resource-currency',
        delta: isCredit ? 1 : -1,
        reason: 'public_transfer' as const,
        counterpartyAccountId: accountId === firstAccount!.accountId ? secondAccount!.accountId : firstAccount!.accountId,
        contractId: null,
        commandExecutionId: `size-boundary-transfer-${monthIndex}-${pairIndex}`,
      };
    });
    const maxLedgerState = M4_SCHEMA.parse({
      ...state,
      economy: {
        ...state.economy,
        ledgerCheckpoint: { ...state.economy.ledgerCheckpoint, throughMonthIndex: 17, throughSequence: 0 },
        ledger,
        ledgerSequence: 936,
      },
    });
    expect(maxLedgerState.events).toHaveLength(1_200);
    expect(maxLedgerState.economy.ledger).toHaveLength(936);
    let portableBytes: number | null = null;
    try {
      const archive = createM4PortableArchive(maxLedgerState, 1_700_000_000_000, events, {
        officeProvinceById: OFFICE_PROVINCES,
      });
      const serialized = serializeM4PortableArchive(archive);
      portableBytes = new TextEncoder().encode(serialized).byteLength;
      const reopened = parseM4PortableArchive(serialized, { officeProvinceById: OFFICE_PROVINCES });
      expect(reopened.state.events).toHaveLength(1_200);
      expect(reopened.state.economy.ledger).toHaveLength(936);
      expect(reopened.history.events).toHaveLength(events.length);
    } catch (error) {
      if (!(error instanceof ArchiveError) || error.code !== 'EXPORT_TOO_LARGE') throw error;
    }
    expect(portableBytes).not.toBeNull();
    expect(portableBytes!).toBeLessThanOrEqual(MAX_ARCHIVE_BYTES);
  }, 60_000);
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

describe('M4 health projection from validated history', () => {
  it('[M4-HEALTH-PROJ-01] rejects a fabricated injury that history does not project', () => {
    const base = createFixture('m4-health-injury');
    const characterId = base.state.characters[0]!.characterId;
    const fixture = makeMonthFixture(base, 1, [injuryDraft(characterId)], {
      [characterId]: { injuries: [{ area: 'torso', level: 2, remainingRecoveryMonths: 4 }] },
    });
    const history = createM4PortableHistoryV3(fixture.historyBody);
    const header = createM4DurableHeaderV3(fixture.headerBody);

    expect(() => validateM4ArchiveState(
      fixture.state,
      history,
      { officeProvinceById: OFFICE_PROVINCES },
      header,
    )).toThrow(/health|projection|injur/i);
  });

  it('[M4-HEALTH-PROJ-02] accepts an injury projected from combat history', () => {
    const base = createFixture('m4-health-injury-valid');
    const characterId = base.state.characters[0]!.characterId;
    const fixture = makeMonthFixture(base, 1, [injuryDraft(characterId)], {
      [characterId]: { injuries: [{ area: 'head', level: 1, remainingRecoveryMonths: 2 }] },
    });
    const history = createM4PortableHistoryV3(fixture.historyBody);
    const header = createM4DurableHeaderV3(fixture.headerBody);

    expect(() => validateM4ArchiveState(
      fixture.state,
      history,
      { officeProvinceById: OFFICE_PROVINCES },
      header,
    )).not.toThrow();
  });

  it('[M4-HEALTH-PROJ-03] rejects fabricated captivity and escape timestamps', () => {
    const base = createFixture('m4-health-captivity');
    const [captiveId, captorId] = sortedCharacterIds(base);
    const capture = makeMonthFixture(base, 1, [captureDraft(captorId!, captiveId!, 1)], {
      [captiveId!]: {
        captivity: { captorCharacterId: captorId!, capturedMonthIndex: 1 },
      },
    });
    const captureHistory = createM4PortableHistoryV3(capture.historyBody);
    const captureHeader = createM4DurableHeaderV3(capture.headerBody);
    expect(() => validateM4ArchiveState(
      capture.state,
      captureHistory,
      { officeProvinceById: OFFICE_PROVINCES },
      captureHeader,
    )).not.toThrow();

    const fabricated = M4_SCHEMA.parse({
      ...capture.state,
      healthByCharacterId: {
        ...capture.state.healthByCharacterId,
        [captiveId!]: {
          ...capture.state.healthByCharacterId[captiveId!]!,
          lastEscapeAttemptMonthIndex: 1,
        },
      },
    }) as M4WorldState;
    expect(() => validateM4ArchiveState(
      fabricated,
      captureHistory,
      { officeProvinceById: OFFICE_PROVINCES },
      captureHeader,
    )).toThrow(/health|projection|captiv|escape/i);

    const wrongExit = M4_SCHEMA.parse({
      ...capture.state,
      healthByCharacterId: {
        ...capture.state.healthByCharacterId,
        [captiveId!]: {
          ...capture.state.healthByCharacterId[captiveId!]!,
          lastCaptivityExitMonthIndex: 0,
        },
      },
    }) as M4WorldState;
    expect(() => validateM4ArchiveState(
      wrongExit,
      captureHistory,
      { officeProvinceById: OFFICE_PROVINCES },
      captureHeader,
    )).toThrow(/health|projection|captiv|escape/i);

    const capturedState = M4_SCHEMA.parse({
      ...capture.state,
      healthByCharacterId: {
        ...capture.state.healthByCharacterId,
        [captiveId!]: {
          ...capture.state.healthByCharacterId[captiveId!]!,
          captivity: null,
        },
      },
    }) as M4WorldState;
    expect(() => validateM4ArchiveState(
      capturedState,
      captureHistory,
      { officeProvinceById: OFFICE_PROVINCES },
      captureHeader,
    )).toThrow(/health|projection|captiv|escape/i);

    const uncaptured = makeMonthFixture(base, 1, [], {
      [captiveId!]: {
        captivity: { captorCharacterId: captorId!, capturedMonthIndex: 1 },
      },
    });
    expect(() => validateM4ArchiveState(
      uncaptured.state,
      createM4PortableHistoryV3(uncaptured.historyBody),
      { officeProvinceById: OFFICE_PROVINCES },
      createM4DurableHeaderV3(uncaptured.headerBody),
    )).toThrow(/health|projection|captiv|escape/i);
  });

  it('[M4-HEALTH-PROJ-07] projects escape, release and failed escape lifecycles', () => {
    const base = createFixture('m4-health-escape');
    const [captiveId, captorId] = sortedCharacterIds(base);
    const captureAtOne = { ...captureDraft(captorId!, captiveId!, 1), monthIndex: 1 };
    const validate = (fixture: MonthFixture) => validateM4ArchiveState(
      fixture.state,
      createM4PortableHistoryV3(fixture.historyBody),
      { officeProvinceById: OFFICE_PROVINCES },
      createM4DurableHeaderV3(fixture.headerBody),
    );

    const escaped = makeMonthFixture(
      base,
      3,
      [captureAtOne, escapeDraft(captorId!, captiveId!, 3, true)],
      {
        [captiveId!]: {
          lastEscapeAttemptMonthIndex: 3,
          lastCaptivityExitMonthIndex: 3,
        },
      },
    );
    expect(() => validate(escaped)).not.toThrow();
    for (const override of [
      { lastEscapeAttemptMonthIndex: 2 },
      { lastCaptivityExitMonthIndex: 2 },
    ]) {
      const fabricated = M4_SCHEMA.parse({
        ...escaped.state,
        healthByCharacterId: {
          ...escaped.state.healthByCharacterId,
          [captiveId!]: {
            ...escaped.state.healthByCharacterId[captiveId!]!,
            ...override,
          },
        },
      }) as M4WorldState;
      expect(() => validateM4ArchiveState(
        fabricated,
        createM4PortableHistoryV3(escaped.historyBody),
        { officeProvinceById: OFFICE_PROVINCES },
        createM4DurableHeaderV3(escaped.headerBody),
      )).toThrow(/health|projection|captiv|escape/i);
    }

    const released = makeMonthFixture(
      base,
      3,
      [captureAtOne, releaseDraft(captorId!, captiveId!, 3)],
      { [captiveId!]: { lastCaptivityExitMonthIndex: 3 } },
    );
    expect(() => validate(released)).not.toThrow();

    const failed = makeMonthFixture(
      base,
      3,
      [captureAtOne, escapeDraft(captorId!, captiveId!, 3, false)],
      {
        [captiveId!]: {
          captivity: { captorCharacterId: captorId!, capturedMonthIndex: 1 },
          lastEscapeAttemptMonthIndex: 3,
        },
      },
    );
    expect(() => validate(failed)).not.toThrow();
  });

  it('[M4-HEALTH-PROJ-04] rejects fabricated vitality and energy after a combat round', () => {
    const base = createFixture('m4-health-vitality');
    const [actorId, targetId] = sortedCharacterIds(base);
    const fixture = makeMonthFixture(base, 1, [strikeDraft(actorId!, targetId!, 200, 900)], {
      [actorId!]: { energy: 900 },
      [targetId!]: { vitality: 800 },
    });
    const history = createM4PortableHistoryV3(fixture.historyBody);
    const header = createM4DurableHeaderV3(fixture.headerBody);
    expect(() => validateM4ArchiveState(
      fixture.state,
      history,
      { officeProvinceById: OFFICE_PROVINCES },
      header,
    )).not.toThrow();

    for (const override of [{ vitality: 1_000 }, { energy: 1_000 }]) {
      const fabricated = M4_SCHEMA.parse({
        ...fixture.state,
        healthByCharacterId: {
          ...fixture.state.healthByCharacterId,
          [override.vitality === undefined ? actorId! : targetId!]: {
            ...fixture.state.healthByCharacterId[override.vitality === undefined ? actorId! : targetId!]!,
            ...override,
          },
        },
      }) as M4WorldState;
      expect(() => validateM4ArchiveState(
        fabricated,
        history,
        { officeProvinceById: OFFICE_PROVINCES },
        header,
      )).toThrow(/health|projection/i);
    }
  });

  it('[M4-HEALTH-PROJ-05] generated damage and energy must match projected health', () => {
    const base = createFixture('m4-health-property');
    const [actorId, targetId] = sortedCharacterIds(base);
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 250 }),
      fc.integer({ min: 0, max: 1_000 }),
      (damage, energyAfter) => {
        const fixture = makeMonthFixture(base, 1, [strikeDraft(actorId!, targetId!, damage, energyAfter)], {
          [actorId!]: { energy: energyAfter },
          [targetId!]: { vitality: 1_000 - damage },
        });
        const history = createM4PortableHistoryV3(fixture.historyBody);
        const header = createM4DurableHeaderV3(fixture.headerBody);
        expect(() => validateM4ArchiveState(
          fixture.state,
          history,
          { officeProvinceById: OFFICE_PROVINCES },
          header,
        )).not.toThrow();

        const fabricated = M4_SCHEMA.parse({
          ...fixture.state,
          healthByCharacterId: {
            ...fixture.state.healthByCharacterId,
            [targetId!]: {
              ...fixture.state.healthByCharacterId[targetId!]!,
              vitality: Math.min(1_000, 1_000 - damage + 1),
            },
          },
        }) as M4WorldState;
        expect(() => validateM4ArchiveState(
          fabricated,
          history,
          { officeProvinceById: OFFICE_PROVINCES },
          header,
        )).toThrow(/health|projection/i);
      },
    ), { numRuns: 10 });
  });

  it('[M4-HEALTH-PROJ-08] generated injuries must match projected area and level', () => {
    const base = createFixture('m4-health-injury-property');
    const characterId = base.state.characters[0]!.characterId;
    fc.assert(fc.property(
      fc.constantFrom<'head' | 'torso' | 'arm' | 'leg'>('head', 'torso', 'arm', 'leg'),
      fc.integer({ min: 1, max: 3 }),
      (area, levelValue) => {
        const level = levelValue as 1 | 2 | 3;
        const recoveryMonths = INJURY_RECOVERY_BY_LEVEL[level];
        const fixture = makeMonthFixture(base, 1, [injuryDraft(characterId, area, level)], {
          [characterId]: { injuries: [{ area, level, remainingRecoveryMonths: recoveryMonths }] },
        });
        const history = createM4PortableHistoryV3(fixture.historyBody);
        const header = createM4DurableHeaderV3(fixture.headerBody);
        expect(() => validateM4ArchiveState(
          fixture.state,
          history,
          { officeProvinceById: OFFICE_PROVINCES },
          header,
        )).not.toThrow();

        const fabricated = M4_SCHEMA.parse({
          ...fixture.state,
          healthByCharacterId: {
            ...fixture.state.healthByCharacterId,
            [characterId]: {
              ...fixture.state.healthByCharacterId[characterId]!,
              injuries: [{
                area,
                level: (level % 3) + 1,
                remainingRecoveryMonths: recoveryMonths,
              }],
            },
          },
        }) as M4WorldState;
        expect(() => validateM4ArchiveState(
          fabricated,
          history,
          { officeProvinceById: OFFICE_PROVINCES },
          header,
        )).toThrow(/health|projection|injur/i);
      },
    ), { numRuns: 10 });
  });

  it('[M4-HEALTH-PROJ-09] validates the post-marker projection across a source floor gap', () => {
    const seed = 'm4-health-floor-gap';
    const source = createFixture(seed);
    // Drop every source event before the head: the M4 suffix is complete while
    // the M3 prefix is unavailable.
    const sourceFloorSequence = source.m3.eventSequence;
    const base = createFixture(seed, { sourceFloorSequence });
    expect(base.history.legacyEventsUnavailable).toBe(sourceFloorSequence - 1);
    expect(base.history.legacyEventsUnavailable).toBeGreaterThan(0);
    expect(base.history.events.some((event) => event.type === 'world_upgraded')).toBe(true);
    expect(base.history.events.every((event) => event.sequence >= sourceFloorSequence)).toBe(true);

    const characterId = base.state.characters[0]!.characterId;
    const injury = { area: 'head', level: 1 as const, remainingRecoveryMonths: 2 };
    const validate = (fixture: MonthFixture) => validateM4ArchiveState(
      fixture.state,
      createM4PortableHistoryV3(fixture.historyBody),
      { officeProvinceById: OFFICE_PROVINCES },
      createM4DurableHeaderV3(fixture.headerBody),
    );

    const valid = makeMonthFixture(base, 1, [injuryDraft(characterId)], {
      [characterId]: { injuries: [injury] },
    });
    expect(() => validate(valid)).not.toThrow();

    const archive = createM4PortableArchive(valid.state, 1_700_000_000_000, valid.events, {
      officeProvinceById: OFFICE_PROVINCES,
    });
    const parsed = parseM4PortableArchive(
      serializeM4PortableArchive(archive),
      { officeProvinceById: OFFICE_PROVINCES },
    );
    expect(parsed.state.healthByCharacterId[characterId]!.injuries).toEqual([injury]);
    expect(parsed.history.legacyEventsUnavailable).toBe(sourceFloorSequence - 1);

    const forgedInjury = makeMonthFixture(base, 1, [], {
      [characterId]: { injuries: [injury] },
    });
    expect(() => validate(forgedInjury)).toThrow(/health|projection|injur/i);

    const [captiveId, captorId] = sortedCharacterIds(base);
    const forgedCapture = makeMonthFixture(base, 1, [], {
      [captiveId!]: {
        captivity: { captorCharacterId: captorId!, capturedMonthIndex: 1 },
      },
    });
    expect(() => validate(forgedCapture)).toThrow(/health|projection|captiv/i);

    const validCapture = makeMonthFixture(
      base,
      1,
      [captureDraft(captorId!, captiveId!, 1)],
      {
        [captiveId!]: {
          captivity: { captorCharacterId: captorId!, capturedMonthIndex: 1 },
        },
      },
    );
    expect(() => validate(validCapture)).not.toThrow();
  });

  it('[M4-HEALTH-PROJ-06] round-trips non-empty injury and captivity history', () => {
    const base = createFixture('m4-health-round-trip');
    const [captiveId, captorId] = sortedCharacterIds(base);
    const fixture = makeMonthFixture(
      base,
      1,
      [injuryDraft(captiveId!), captureDraft(captorId!, captiveId!, 1)],
      {
        [captiveId!]: {
          injuries: [{ area: 'head', level: 1, remainingRecoveryMonths: 2 }],
          captivity: { captorCharacterId: captorId!, capturedMonthIndex: 1 },
        },
      },
    );
    const archive = createM4PortableArchive(
      fixture.state,
      1_700_000_000_000,
      fixture.events,
      { officeProvinceById: OFFICE_PROVINCES },
    );
    const parsed = parseM4PortableArchive(
      serializeM4PortableArchive(archive),
      { officeProvinceById: OFFICE_PROVINCES },
    );
    const health = parsed.state.healthByCharacterId[captiveId!]!;
    expect(health.injuries).toEqual([{ area: 'head', level: 1, remainingRecoveryMonths: 2 }]);
    expect(health.captivity).toEqual({ captorCharacterId: captorId!, capturedMonthIndex: 1 });
  });
});


describe('M4 per-class monthly budgets and imported size limits', () => {
  it('rejects public-command events attributed to a monthly advance execution', () => {
    const base = createFixture('m4-archive-advance-class-attribution');
    const characterId = base.state.characters[0]!.characterId;
    fc.assert(fc.property(fc.integer({ min: 1, max: 5 }), (count) => {
      const invalid = makeMonthFixture(base, 1, [
        monthAdvancedDraft(1, 'advance-with-public'),
        ...Array.from({ length: 6 }, (_, index) => ({
          ...settlementDraft(`shinobi-m3:settlement-s${index + 1}`),
          commandExecutionId: 'advance-with-public',
        })),
        ...Array.from({ length: count }, () => publicInitializationDraft(characterId, 'advance-with-public')),
      ]);
      expect(() => validateM4PortableHistoryV3(sealHistory(
        invalid.historyBody as unknown as Record<string, unknown>,
      ))).toThrow(/execution|command|budget/i);
    }), { seed: 20261207, numRuns: 8 });
  });

  it('requires each post-migration month to have one advance and six distinct settlements', () => {
    const base = createFixture('m4-archive-advance-execution');
    const settlementIds = Array.from({ length: 6 }, (_, index) => `shinobi-m3:settlement-s${index + 1}`);
    const valid = makeMonthFixture(base, 1, [
      monthAdvancedDraft(1),
      ...settlementIds.map((settlementId) => settlementDraft(settlementId)),
    ]);
    expect(() => validateM4PortableHistoryV3(createM4PortableHistoryV3(valid.historyBody))).not.toThrow();

    const missingAdvance = makeMonthFixture(base, 1, settlementIds.map((settlementId) => settlementDraft(settlementId)), {}, {
      omitAdvance: true,
    });
    expect(() => validateM4PortableHistoryV3(sealHistory(
      missingAdvance.historyBody as unknown as Record<string, unknown>,
    ))).toThrow(/advance|month|budget/i);
    const duplicateSettlementIds = [...settlementIds];
    duplicateSettlementIds[0] = duplicateSettlementIds[1]!;
    const duplicateSettlements = makeMonthFixture(base, 1, [
      monthAdvancedDraft(1),
      ...duplicateSettlementIds.map((settlementId) => settlementDraft(settlementId)),
    ]);
    expect(() => validateM4PortableHistoryV3(sealHistory(
      duplicateSettlements.historyBody as unknown as Record<string, unknown>,
    ))).toThrow(/settlement|advance|budget/i);

    fc.assert(fc.property(fc.boolean(), fc.integer({ min: 0, max: 5 }), (omitAdvance, duplicateIndex) => {
      const ids = [...settlementIds];
      if (!omitAdvance) ids[duplicateIndex] = ids[(duplicateIndex + 1) % ids.length]!;
      const drafts = [
        ...(omitAdvance ? [] : [monthAdvancedDraft()]),
        ...ids.map((settlementId) => settlementDraft(settlementId)),
      ];
      const invalid = makeMonthFixture(base, 1, drafts, {}, { omitAdvance });
      expect(() => validateM4PortableHistoryV3(sealHistory(
        invalid.historyBody as unknown as Record<string, unknown>,
      ))).toThrow(/advance|settlement|month|budget/i);
    }), { seed: 20261210, numRuns: 24 });
  });

  it('rejects ordinary command event groups over five across generated histories', () => {
    fc.assert(fc.property(fc.integer({ min: 6, max: 12 }), (count) => {
      const base = createFixture('m4-archive-command-group');
      const characterId = base.state.characters[0]!.characterId;
      const fixture = makeMonthFixture(
        base,
        1,
        Array.from({ length: count }, () => publicInitializationDraft(characterId)),
      );
      const history = sealHistory(fixture.historyBody as unknown as Record<string, unknown>);
      expect(() => validateM4PortableHistoryV3(history)).toThrow(/execution|command|budget/i);
    }), { seed: 20261206, numRuns: 8 });
  });

  it('enforces non-advance execution-ID boundaries in month zero and advanced months', () => {
    const base = createFixture('m4-archive-historical-executions');
    const characterId = base.state.characters[0]!.characterId;
    const historyWithExecutionCount = (count: number, monthIndex: 0 | 1) => {
      const drafts = [
        ...(monthIndex === 1 ? [
          monthAdvancedDraft(1),
          ...Array.from({ length: 6 }, (_, index) => settlementDraft(`shinobi-m3:settlement-s${index + 1}`)),
        ] : []),
        ...Array.from({ length: count }, (_, index) => publicInitializationDraft(characterId, `historical-${index}`)),
      ];
      return makeMonthFixture(base, monthIndex, drafts).historyBody;
    };
    fc.assert(fc.property(fc.integer({ min: 0, max: 64 }), (count) => {
      const validate = () => validateM4PortableHistoryV3(sealHistory(
        historyWithExecutionCount(count, 1) as unknown as Record<string, unknown>,
      ));
      if (count <= 63) expect(validate).not.toThrow();
      else expect(validate).toThrow(/execution|command|budget/i);
    }), { seed: 20261208, numRuns: 24 });
    expect(() => validateM4PortableHistoryV3(sealHistory(
      historyWithExecutionCount(63, 1) as unknown as Record<string, unknown>,
    ))).not.toThrow();
    expect(() => validateM4PortableHistoryV3(sealHistory(
      historyWithExecutionCount(64, 1) as unknown as Record<string, unknown>,
    ))).toThrow(/execution|command|budget/i);
    expect(() => validateM4PortableHistoryV3(sealHistory(
      historyWithExecutionCount(64, 0) as unknown as Record<string, unknown>,
    ))).not.toThrow();
    expect(() => validateM4PortableHistoryV3(sealHistory(
      historyWithExecutionCount(65, 0) as unknown as Record<string, unknown>,
    ))).toThrow(/execution|command|budget/i);
  });

  it('rejects initialization-class events outside month zero across generated months', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 12 }), (monthIndex) => {
      const base = createFixture('m4-archive-late-initialization');
      const characterId = base.state.characters[0]!.characterId;
      const history = sealHistory(makeMonthFixture(base, monthIndex, [{
        ...publicInitializationDraft(characterId),
        budgetClass: 'initialization',
        commandExecutionId: null,
      }]).historyBody as unknown as Record<string, unknown>);
      expect(() => validateM4PortableHistoryV3(history)).toThrow(/initialization|month|budget/i);
    }), { seed: 20261209, numRuns: 8 });
  });

  it('[M4-BUDGET-CAP-01] accepts 64 health_monthly events and rejects 65', () => {
    const base = createFixture('m4-budget-health');
    const characterId = base.state.characters[0]!.characterId;
    const boundary = makeMonthFixture(
      base,
      1,
      Array.from({ length: 64 }, () => recoveryDraft(characterId)),
    );
    const boundaryHistory = createM4PortableHistoryV3(boundary.historyBody);
    const boundaryHeader = createM4DurableHeaderV3(boundary.headerBody);
    expect(() => validateM4PortableHistoryV3(boundaryHistory, { header: boundaryHeader })).not.toThrow();

    const over = makeMonthFixture(
      base,
      1,
      Array.from({ length: 65 }, () => recoveryDraft(characterId)),
    );
    const forgedHistory = sealHistory(over.historyBody as unknown as Record<string, unknown>);
    const forgedHeader = forgeHeader(over.headerBody);
    expect(m4PortableHistoryChecksum(replaceChecksum(forgedHistory))).toBe(forgedHistory.checksum);
    expect(() => validateM4PortableHistoryV3(forgedHistory, { header: forgedHeader }))
      .toThrow(/health_monthly|class cap|budget/i);
  });

  it('[M4-BUDGET-CAP-02] accepts 6 economy_monthly events and rejects 7', () => {
    const base = createFixture('m4-budget-economy');
    const settlements = (count: number) => Array.from({ length: count }, (_, index) =>
      settlementDraft(`shinobi-m3:settlement-s${index + 1}`));
    const boundary = makeMonthFixture(base, 1, settlements(6));
    const boundaryHistory = createM4PortableHistoryV3(boundary.historyBody);
    const boundaryHeader = createM4DurableHeaderV3(boundary.headerBody);
    expect(() => validateM4PortableHistoryV3(boundaryHistory, { header: boundaryHeader })).not.toThrow();

    const over = makeMonthFixture(base, 1, settlements(7));
    expect(() => validateM4PortableHistoryV3(
      sealHistory(over.historyBody as unknown as Record<string, unknown>),
      { header: forgeHeader(over.headerBody) },
    )).toThrow(/economy_monthly|class cap|budget/i);
  });

  it('[M4-BUDGET-CAP-03] enforces 315 public_command events without combat and 310 with it', () => {
    const base = createFixture('m4-budget-public');
    const characterId = base.state.characters[0]!.characterId;
    const drafts = (count: number) => [
      injuryDraft(characterId),
      ...Array.from({ length: count }, (_, index) => publicInitializationDraft(characterId, `public-${Math.floor(index / 5) % 62}`)),
    ];
    const plain = (count: number) =>
      Array.from({ length: count }, (_, index) => publicInitializationDraft(characterId, `public-${Math.floor(index / 5)}`));

    const settlements = Array.from({ length: 6 }, (_, index) => settlementDraft(`shinobi-m3:settlement-s${index + 1}`));
    const plainBoundary = makeMonthFixture(base, 1, [...plain(315), ...settlements]);
    const plainHistory = createM4PortableHistoryV3(plainBoundary.historyBody);
    const plainHeader = createM4DurableHeaderV3(plainBoundary.headerBody);
    expect(plainHeader.currentMonthBudgetCounts.public_command).toBe(315);
    expect(() => validateM4PortableHistoryV3(plainHistory, { header: plainHeader })).not.toThrow();
    const overflowEvent = m4ArchiveEventSchema.parse({
      ...publicInitializationDraft(characterId, 'public-62'),
      eventFormatVersion: 4,
      id: formatSequenceId('evt', plainHistory.headSequence + 1),
      monthIndex: 1,
      sequence: plainHistory.headSequence + 1,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
    }) as M4ArchiveEvent;
    expect(() => validateM4PortableHistoryV3(
      sealHistory({
        ...replaceChecksum(plainHistory),
        headSequence: plainHistory.headSequence + 1,
        events: [...plainHistory.events, overflowEvent],
      } as unknown as Record<string, unknown>),
    )).toThrow(/public_command|class cap|execution|budget/i);

    const boundary = makeMonthFixture(base, 1, [...drafts(310), ...settlements], {
      [characterId]: { injuries: [{ area: 'head', level: 1, remainingRecoveryMonths: 2 }] },
    });
    const boundaryHistory = createM4PortableHistoryV3(boundary.historyBody);
    const boundaryHeader = createM4DurableHeaderV3(boundary.headerBody);
    expect(boundaryHeader.currentMonthBudgetCounts.public_command).toBe(310);
    expect(() => validateM4PortableHistoryV3(boundaryHistory, { header: boundaryHeader })).not.toThrow();

    const over = makeMonthFixture(base, 1, [...drafts(311), ...settlements]);
    expect(() => validateM4PortableHistoryV3(
      sealHistory(over.historyBody as unknown as Record<string, unknown>),
      { header: forgeHeader(over.headerBody) },
    )).toThrow(/public_command|class cap|budget/i);
  }, 15_000);

  it('[M4-BUDGET-CAP-04] rejects a forged header whose class count exceeds its cap', () => {
    const base = createFixture('m4-budget-header');
    const fixture = makeMonthFixture(base, 1, []);
    const body = {
      ...fixture.headerBody,
      currentMonthBudgetCounts: {
        ...fixture.headerBody.currentMonthBudgetCounts,
        health_monthly: 65,
      },
    };
    expect(() => validateM4DurableHeaderV3(forgeHeader(body)))
      .toThrow(/health_monthly|cap|budget/i);
  });

  it('[M4-PER-13] refuses portable export above the exact 8 MiB boundary without mutation', () => {
    const source = {
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      hashAlgorithm: HASH_ALGORITHM,
      engineVersion: M4_ENGINE_VERSION,
      contentManifestHash: `sha256:${'a'.repeat(64)}`,
      checksum: `sha256:${'b'.repeat(64)}`,
      exportedAtEpochMs: 0,
      state: {},
      objectiveHistory: {},
      padding: '',
    } as unknown as M4PortableArchive;

    const baseBytes = new TextEncoder().encode(JSON.stringify(source)).byteLength;
    const exact = {
      ...source,
      padding: 'x'.repeat(MAX_ARCHIVE_BYTES - baseBytes),
    } as unknown as M4PortableArchive;
    const exactText = serializeM4PortableArchive(exact);
    expect(new TextEncoder().encode(exactText).byteLength).toBe(MAX_ARCHIVE_BYTES);

    const over = {
      ...exact,
      padding: `${(exact as unknown as { padding: string }).padding}x`,
    } as unknown as M4PortableArchive;
    const before = JSON.stringify(over);
    expect(codeOf(() => serializeM4PortableArchive(over))).toBe('EXPORT_TOO_LARGE');
    expect(JSON.stringify(over)).toBe(before);
  });

  it('[M4-PER-14] enforces the 8 MiB import limit before JSON parsing', () => {
    const { state, history } = createFixture('m4-import-size');
    const archive = createM4PortableArchive(state, 1_700_000_000_000, history.events, {
      officeProvinceById: OFFICE_PROVINCES,
    });
    const text = serializeM4PortableArchive(archive);
    const bytes = new TextEncoder().encode(text).byteLength;
    const exact = `${text}${' '.repeat(MAX_ARCHIVE_BYTES - bytes)}`;
    expect(new TextEncoder().encode(exact).byteLength).toBe(MAX_ARCHIVE_BYTES);
    expect(() => parseM4PortableArchive(exact, { officeProvinceById: OFFICE_PROVINCES })).not.toThrow();

    expect(codeOf(() => parseM4PortableArchive(`${exact} `, {
      officeProvinceById: OFFICE_PROVINCES,
    }))).toBe('IMPORT_TOO_LARGE');
    expect(codeOf(() => parseM4PortableArchive('x'.repeat(MAX_ARCHIVE_BYTES + 1), {
      officeProvinceById: OFFICE_PROVINCES,
    }))).toBe('IMPORT_TOO_LARGE');
  });
});
