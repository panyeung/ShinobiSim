import { canonicalJson, sha256Hex } from './hash';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { createM5World } from './m5WorldCreation';
import { M5_OFFICE_PROVINCE_BY_ID } from './m5State';
import type { M5WorldState } from './m5Types';
import { checkM6EventBudget, type M6BudgetEmission } from './m6Budget';
import { createM6ContentRegistry, m6Content } from './m6Content';
import { createM6WorldStateSchema } from './m6State';
import {
  M6_CONTENT_PACK_VERSION,
  M6_ENGINE_VERSION,
  M6_EVENT_FORMAT_VERSION,
  M6_MAX_EVENTS,
  M6_SCHEMA_VERSION,
  m6EmittedEventSchema,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from './m6Types';
import type { ContentRegistry } from './registry';
import { buildInitialNationFormedDrafts, createInitialCivics } from '../civics/nations';
import { CIVICS_INITIAL_KNOWLEDGE_IDS, type CivicsKnowledge } from '../civics/types';

export interface CreateM6WorldOptions {
  readonly seed: string;
  readonly registry?: ContentRegistry;
  readonly professionId?: string | null;
}

export interface UpgradeM5StateToM6Options {
  readonly registry?: ContentRegistry;
  /** `new` for the fresh M6 world bootstrap, `migrated` for M5→M6 upgrades. */
  readonly origin?: 'new' | 'migrated';
  /** Optional precomputed hex digest (M5 archive history digest) for migrations. */
  readonly sourceHistoryDigest?: string;
}

function assertM6Registry(registry: ContentRegistry): void {
  // Throws when the registry does not pin the M6 content pack.
  m6Content(registry);
}

function initialCivicsFor(state: M5WorldState, registry: ContentRegistry) {
  const pack = m6Content(registry);
  const rules = pack.rules();
  return createInitialCivics(
    {
      clock: { monthIndex: state.clock.monthIndex },
      characters: state.characters.map((character) => ({
        characterId: character.characterId,
        status: character.status,
      })),
      politics: {
        clans: state.politics.clans.map((clan) => ({
          clanId: clan.clanId,
          leaderCharacterId: clan.leaderCharacterId,
        })),
        clanMemberships: state.politics.clanMemberships.map((membership) => ({
          clanId: membership.clanId,
          characterId: membership.characterId,
          status: membership.status,
        })),
      },
    },
    {
      rules: () => ({
        legitimacy: rules.legitimacy,
        secession: rules.secession,
        initialNations: rules.initialNations,
      }),
    },
  );
}

function canonicalRefs(refs: readonly { kind: string; id: string }[]): { kind: string; id: string }[] {
  const byKey = new Map<string, { kind: string; id: string }>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function initialKnowledgeDrafts(
  knowledge: readonly CivicsKnowledge[],
  budgetClass: 'initialization' | 'migration',
): Array<{
  readonly type: 'knowledge_invented';
  readonly budgetClass: 'initialization' | 'migration';
  readonly participants: readonly { kind: string; id: string }[];
  readonly payload: {
    readonly knowledgeId: string;
    readonly origin: 'initial';
    readonly inventorId: null;
    readonly projectId: null;
    readonly carrierIds: readonly string[];
  };
}> {
  const entries = new Map(knowledge.map((entry) => [entry.knowledgeId, entry]));
  return [...CIVICS_INITIAL_KNOWLEDGE_IDS].map((knowledgeId) => {
    const entry = entries.get(knowledgeId);
    const carrierIds = entry === undefined ? [] : [...entry.carrierIds];
    return {
      type: 'knowledge_invented' as const,
      budgetClass,
      participants: canonicalRefs([
        { kind: 'knowledge', id: knowledgeId },
        ...carrierIds.map((id) => ({ kind: 'character', id })),
      ]),
      payload: {
        knowledgeId,
        origin: 'initial' as const,
        inventorId: null,
        projectId: null,
        carrierIds,
      },
    };
  });
}

/**
 * Pure M5→M6 upgrade shared by fresh world creation and the C9 migration
 * (design §2). Keeps the complete M5 history byte-for-byte before the single
 * v6 `world_upgraded` marker, appends the 6 civics initialization/migration
 * events, derives M6 world/controller IDs and calls `createInitialCivics`
 * against the source clans/characters. The returned state is validated by the
 * strict M6 schema before it is returned.
 */
export function upgradeM5StateToM6(
  m5State: M5WorldState,
  options: UpgradeM5StateToM6Options = {},
): M6WorldState {
  const registry = options.registry ?? createM6ContentRegistry();
  assertM6Registry(registry);
  const content = registry.manifest();
  const origin = options.origin ?? 'migrated';
  const historyEvents = m5State.events.filter((event) =>
    event.sequence >= m5State.archiveFloorSequence && event.sequence <= m5State.eventSequence);
  const sourceHistoryDigest = options.sourceHistoryDigest
    ?? sha256Hex(canonicalJson({
      archiveFloorSequence: m5State.archiveFloorSequence,
      legacyEventsUnavailable: m5State.legacyEventsUnavailable,
      events: historyEvents,
    }));
  const migrationId = sha256Hex(canonicalJson([
    m5State.worldId,
    m5State.archiveFloorSequence,
    m5State.legacyEventsUnavailable,
    sourceHistoryDigest,
    content.hash,
  ]));
  const targetOrigin = origin === 'new' ? 'new' : `migrated:${migrationId}`;
  const worldId = deriveStableId('world', canonicalJson([
    M6_ENGINE_VERSION, M6_SCHEMA_VERSION, content.hash, m5State.seed, targetOrigin,
  ]));
  const controllerId = deriveStableId(
    'player',
    `${M6_ENGINE_VERSION}|${worldId}|controller|${m5State.seed}`,
  );
  const civics = initialCivicsFor(m5State, registry);
  const civicsBudgetClass: 'initialization' | 'migration' = origin === 'new' ? 'initialization' : 'migration';
  const markerSequence = m5State.eventSequence + 1;
  const monthIndex = m5State.clock.monthIndex;

  const marker = m6EmittedEventSchema.parse({
    eventFormatVersion: M6_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m5State.worldId,
      sourceEngineVersion: '0.7.0',
      sourceSchemaVersion: 7,
      sourceArchiveFloorSequence: m5State.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m5State.legacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M6_ENGINE_VERSION,
      targetSchemaVersion: M6_SCHEMA_VERSION,
      targetOrigin,
      targetContentVersion: M6_CONTENT_PACK_VERSION,
      targetContentHash: content.hash,
      migrationId,
    },
  }) as M6ArchiveEvent;

  let sequence = markerSequence;
  const civicsDrafts = [
    ...buildInitialNationFormedDrafts(civics.nations, civicsBudgetClass),
    ...initialKnowledgeDrafts(civics.knowledge, civicsBudgetClass),
  ];
  const civicsEvents: M6ArchiveEvent[] = civicsDrafts.map((draft) => {
    sequence += 1;
    return m6EmittedEventSchema.parse({
      eventFormatVersion: M6_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', sequence),
      monthIndex,
      sequence,
      participants: canonicalRefs(draft.participants),
      causalRefs: [],
      visibility: 'objective',
      budgetClass: draft.budgetClass,
      commandExecutionId: null,
      type: draft.type,
      payload: draft.payload,
    }) as M6ArchiveEvent;
  });

  const allEvents = [...(m5State.events as unknown as M6ArchiveEvent[]), marker, ...civicsEvents];
  const retained = allEvents.slice(-M6_MAX_EVENTS);
  const retainedCurrentMonth = retained.filter((event) => event.monthIndex === monthIndex);
  const candidate = {
    ...(structuredClone(m5State) as unknown as Record<string, unknown>),
    schemaVersion: M6_SCHEMA_VERSION,
    engineVersion: M6_ENGINE_VERSION,
    worldId,
    controllerId,
    origin: targetOrigin,
    content,
    events: retained,
    eventSequence: sequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: {
      ...m5State.diagnostics,
      eventsDropped: sequence - retained.length,
    },
    currentMonthEventCount: retainedCurrentMonth.length,
    currentMonthCommandExecutionIds: [...m5State.currentMonthCommandExecutionIds],
    currentMonthBirthCount: m5State.currentMonthBirthCount,
    currentMonthCombatEncounterCount: m5State.currentMonthCombatEncounterCount,
    civics,
  };
  const parsed = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(candidate);
  if (!parsed.success) {
    throw new Error(`M6 world is invalid: ${parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  const state = parsed.data as unknown as M6WorldState;

  if (origin === 'new') {
    // Fresh month-0 budget envelope: every retained event is initialization,
    // migration (the frozen bootstrap markers plus the v6 marker) or the
    // genesis offer's ordinary command.
    const emissions: M6BudgetEmission[] = [];
    for (const event of state.events as unknown as Array<{
      budgetClass?: M6BudgetClass;
      commandExecutionId?: string | null;
    }>) {
      if (event.budgetClass === undefined) continue;
      const budgetClass = event.budgetClass;
      const source = budgetClass === 'initialization'
        ? 'initialization'
        : budgetClass === 'migration'
          ? 'migration'
          : 'ordinary_command';
      emissions.push({
        budgetClass,
        source,
        commandExecutionId: event.commandExecutionId ?? null,
        contractId: null,
        settlementId: null,
      });
    }
    const budget = checkM6EventBudget({
      monthIndex: 0,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions,
    });
    if (!budget.ok) throw new Error(`M6 fresh world exceeds the month-0 budget: ${budget.code}`);
  }
  return state;
}

/**
 * Creates a fresh schema-8 M6 world: the frozen M5 bootstrap history plus the
 * single v6 `world_upgraded` marker, the 6 civics initialization events and the
 * `createInitialCivics` state (2 initial nations, 4 known knowledge entries).
 */
export function createM6World(options: CreateM6WorldOptions): M6WorldState {
  const seed = options.seed.trim();
  if (seed.length === 0 || seed.length > 128) {
    throw new Error('World seed must contain between 1 and 128 characters');
  }
  const registry = options.registry ?? createM6ContentRegistry();
  const m5 = createM5World({
    seed,
    registry,
    ...(options.professionId === undefined ? {} : { professionId: options.professionId }),
  });
  return upgradeM5StateToM6(m5, { registry, origin: 'new' });
}
