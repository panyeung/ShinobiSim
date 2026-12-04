import { canonicalJson } from '../simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../simulation/core/ids';
import type { ContentRegistry } from '../simulation/core/registry';
import {
  MAX_EVENTS,
  M3_ENGINE_VERSION,
  M3_SCHEMA_VERSION,
  m3ArchiveEventSchema,
  m3WorldStateSchema,
  type AnyWorldEvent,
  type M3WorldState,
  type WorldState,
} from '../simulation/core/types';
import { checkM3ArchiveMonthBudget, type M3ObjectiveArchiveHeaderV2 } from './archive';
import type { M2SourceSnapshot } from './m3Source';

/** One proven-missing initialization decision, independent of storage. */
export function assignMigrationOffices(
  livingCharacterIds: readonly string[],
  officeIds: readonly string[],
): readonly { readonly officeId: string; readonly characterId: string }[] {
  const characters = [...livingCharacterIds].sort(compareStableIds);
  const offices = [...officeIds].sort(compareStableIds);
  const count = Math.min(offices.length, characters.length);
  return offices.slice(0, count).map((officeId, index) => ({ officeId, characterId: characters[index]! }));
}

/**
 * A complete history proves a current character was never initialized only
 * when the archive floor is 1 and no legacy history is missing. A shorter
 * prefix is unavailable evidence, never proof of absence.
 */
export function missingInitializationCharacters(
  events: readonly AnyWorldEvent[],
  characters: readonly { readonly characterId: string }[],
  completeHistory: boolean,
): readonly string[] {
  if (!completeHistory) return [];
  const initialized = new Set(
    events
      .filter((event) => event.type === 'character_initialized')
      .map((event) => (event as { payload: { characterId?: unknown } }).payload.characterId)
      .filter((characterId): characterId is string => typeof characterId === 'string'),
  );
  return characters
    .map((character) => character.characterId)
    .filter((characterId) => !initialized.has(characterId))
    .sort(compareStableIds);
}

export interface M2ToM3Migration {
  readonly state: M3WorldState;
  /** Complete target durable history: copied source events plus migration facts. */
  readonly history: AnyWorldEvent[];
  readonly archiveFloorSequence: number;
  readonly contractFactsStartSequence: number;
  readonly sourceDigest: string;
}

function isMonthStartComplete(snapshot: M2SourceSnapshot): boolean {
  const month = snapshot.state.clock.monthIndex;
  const history = snapshot.events;
  if (month === 0) return snapshot.archiveFloorSequence === 1;
  const firstMonthEvent = history.find((event) => event.monthIndex === month);
  return firstMonthEvent !== undefined
    && firstMonthEvent.type === 'month_advanced'
    && firstMonthEvent.sequence >= snapshot.archiveFloorSequence;
}

/**
 * Deterministic M2 0.4.0/schema 4 to M3 0.5.0/schema 5 conversion. The source
 * snapshot is never mutated and its complete ordered history is copied
 * unchanged before the marker and any proven-missing initialization events.
 */
export function migrateM2SourceToM3(
  snapshot: M2SourceSnapshot,
  registry: ContentRegistry,
): M2ToM3Migration {
  const source = snapshot.state;
  const content = registry.manifest();
  const availablePacks = new Set(content.packs.map((pack) => `${pack.id}|${pack.version}|${pack.hash}`));
  for (const pack of source.content.packs) {
    if (!availablePacks.has(`${pack.id}|${pack.version}|${pack.hash}`)) {
      throw new Error('M2 migration source content is not available in the M3 registry');
    }
  }
  const map = registry.m3Map();
  if (!isMonthStartComplete(snapshot)) {
    throw new Error('M2 migration source current month is incomplete; refusing to infer missing history');
  }

  const origin = `migrated:${snapshot.digest.slice('sha256:'.length)}`;
  const worldId = deriveStableId('world', canonicalJson([
    M3_ENGINE_VERSION,
    M3_SCHEMA_VERSION,
    content.hash,
    source.seed,
    origin,
  ]));
  const controllerId = deriveStableId('player', `${M3_ENGINE_VERSION}|${worldId}|controller|${source.seed}`);
  const month = source.clock.monthIndex;

  const livingCharacterIds = source.characters
    .filter((character) => character.status === 'living')
    .map((character) => character.characterId);
  const assignments = assignMigrationOffices(livingCharacterIds, map.offices.map((office) => office.officeId));
  const officeByCharacter = new Map(assignments.map(({ officeId, characterId }) => [characterId, officeId]));
  const assignmentByOffice = new Map(assignments.map(({ officeId, characterId }) => [officeId, characterId]));

  const history: AnyWorldEvent[] = [...snapshot.events];
  let eventSequence = source.eventSequence;
  const append = (body: Record<string, unknown>): void => {
    eventSequence += 1;
    const id = formatSequenceId('evt', eventSequence);
    history.push(m3ArchiveEventSchema.parse({ ...body, id, sequence: eventSequence }));
  };

  const markerSequence = eventSequence + 1;
  append({
    eventFormatVersion: 3,
    monthIndex: month,
    type: 'world_migrated',
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    payload: {
      sourceWorldId: source.worldId,
      sourceChecksum: snapshot.stateChecksum,
      sourceEngineVersion: source.engineVersion,
      sourceSchemaVersion: source.schemaVersion,
      targetEngineVersion: M3_ENGINE_VERSION,
      targetSchemaVersion: M3_SCHEMA_VERSION,
      officeAssignments: assignments,
    },
  });

  const completeHistory = snapshot.archiveFloorSequence === 1 && snapshot.legacyEventsUnavailable === 0;
  const missing = missingInitializationCharacters(snapshot.events, source.characters, completeHistory);
  for (const characterId of missing) {
    const character = source.characters.find((candidate) => candidate.characterId === characterId)!;
    const officeId = officeByCharacter.get(characterId);
    append({
      eventFormatVersion: 3,
      monthIndex: month,
      type: 'character_initialized',
      participants: [{ kind: 'character', id: characterId }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'migration',
      commandExecutionId: null,
      payload: {
        characterId,
        templateId: character.templateId,
        clanId: null,
        officeMembershipOfficeIds: officeId === undefined ? [] : [officeId],
      },
    });
  }

  const retainedEvents = history.slice(-MAX_EVENTS);
  const retainedMonthEvents = retainedEvents.filter((event) => event.monthIndex === month);
  const commandExecutionIds = [...new Set(retainedMonthEvents.flatMap((event) =>
    'eventFormatVersion' in event && event.eventFormatVersion === 3 && event.commandExecutionId !== null
      ? [event.commandExecutionId]
      : []))].sort(compareStableIds);

  const settlements = map.settlements.map(({ settlementId, provinceId, initialPopulation }) => {
    if (initialPopulation === null) throw new Error('M3 initial population is not set in versioned content');
    return { settlementId, provinceId, population: initialPopulation };
  });
  const accounts = map.settlements.flatMap((settlement) => settlement.economy.map((resource) => ({
    kind: 'settlement' as const,
    accountId: deriveStableId('account', `${settlement.settlementId}|${resource.resourceId}`),
    settlementId: settlement.settlementId,
    resourceId: resource.resourceId as M3WorldState['economy']['accounts'][number]['resourceId'],
    balance: resource.initialBalance,
  })));
  const offices = map.offices.map((office) => ({
    officeId: office.officeId,
    settlementId: office.settlementId,
    holderId: assignmentByOffice.get(office.officeId) ?? null,
    mutuallyExclusiveGroupId: 'shinobi-m3:authority-office',
  }));
  const memberships = assignments.map(({ officeId, characterId }) => ({
    officeId,
    characterId,
    status: 'active' as const,
  }));
  const candidate = {
    ...structuredClone(source),
    schemaVersion: M3_SCHEMA_VERSION,
    engineVersion: M3_ENGINE_VERSION,
    worldId,
    controllerId,
    content,
    revision: 0,
    tickCount: month,
    commandLog: [],
    eventSequence,
    events: retainedEvents,
    diagnostics: {
      lastPulse: source.diagnostics.lastPulse,
      eventsDropped: eventSequence - retainedEvents.length,
    },
    characters: structuredClone(source.characters),
    goals: structuredClone(source.goals),
    activities: structuredClone(source.activities),
    focusCharacterId: source.focusCharacterId,
    parentage: structuredClone(source.parentage),
    relationships: structuredClone(source.relationships),
    memories: structuredClone(source.memories),
    mentorLinks: structuredClone(source.mentorLinks),
    completedTeachings: structuredClone(source.completedTeachings),
    archiveFloorSequence: snapshot.archiveFloorSequence,
    legacyEventsUnavailable: snapshot.archiveFloorSequence - 1,
    origin,
    migrationSource: {
      worldId: source.worldId,
      archiveChecksum: snapshot.stateChecksum,
      engineVersion: source.engineVersion,
      schemaVersion: source.schemaVersion,
      contentManifestHash: source.content.hash,
    },
    politics: {
      controlledCharacterId: null,
      provinceControlById: Object.fromEntries(map.provinceIds.map((provinceId) => [provinceId, null])),
      settlementAuthorityById: Object.fromEntries(offices.map((office) => [office.settlementId, office.officeId])),
      clans: map.clans.map(({ clanId }) => ({ clanId })),
      clanMemberships: [],
      memberships,
      offices,
      delegations: [],
    },
    economy: {
      settlements,
      accounts,
      ledgerCheckpoint: {
        throughMonthIndex: month >= 2 ? month - 2 : null,
        throughSequence: 0,
        balancesByAccountId: Object.fromEntries(accounts.map((account) => [account.accountId, account.balance])),
      },
      ledger: [],
      ledgerSequence: 0,
    },
    contracts: [],
    contractFactsStartSequence: markerSequence,
    currentMonthEventCount: retainedMonthEvents.length,
    currentMonthBirthCount: retainedMonthEvents.filter((event) => event.type === 'character_born').length,
    currentMonthCommandExecutionIds: commandExecutionIds,
  };

  const parsed = m3WorldStateSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new Error(
      `M2 to M3 migration produced an invalid world: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`,
    );
  }
  const state = parsed.data;
  const header: M3ObjectiveArchiveHeaderV2 = {
    worldId: state.worldId,
    formatVersion: 2,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
  };
  const budget = checkM3ArchiveMonthBudget(header, history, month, {
    state,
    contentEntities: map.provinceIds.map((id) => ({ kind: 'province' as const, id })),
  });
  if (!budget.ok) {
    throw new Error(`M2 to M3 migration exceeds the month event budget: ${budget.code}`);
  }
  return {
    state,
    history,
    archiveFloorSequence: snapshot.archiveFloorSequence,
    contractFactsStartSequence: markerSequence,
    sourceDigest: snapshot.digest,
  };
}

/** Recovers the source digest encoded in an already-migrated M3 world origin. */
export function migratedSourceDigest(state: M3WorldState): string | undefined {
  if (state.origin === 'new' || state.migrationSource === undefined) return undefined;
  return `sha256:${state.origin.slice('migrated:'.length)}`;
}

/** Type guard used by tests and diagnostics without importing the M2 loader. */
export type { WorldState as M2WorldState };
