import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM6ContentRegistry, m6Content } from '../../src/simulation/core/m6Content';
import {
  M6_BUDGET_SOURCE_CLASSES,
  M6_MONTHLY_CLASS_CAPS,
  checkM6EventBudget,
  type M6BudgetEmission,
} from '../../src/simulation/core/m6Budget';
import {
  advanceM6Month,
  type M6ArchiveBudgetContext,
} from '../../src/simulation/core/m6Engine';
import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../../src/simulation/core/m6Queries';
import {
  checkM6WorldInvariants,
  createM6WorldStateSchema,
  hashM6WorldState,
} from '../../src/simulation/core/m6State';
import {
  M6_ENGINE_VERSION,
  M6_EVENT_BUDGET_CLASSES,
  M6_EVENT_FORMAT_VERSION,
  M6_MAX_MIGRATION_EVENTS,
  M6_SCHEMA_VERSION,
  m6EmittedEventSchema,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6EmittedEvent,
  type M6WorldState,
} from '../../src/simulation/core/m6Types';
import { createM6World, upgradeM5StateToM6 } from '../../src/simulation/core/m6WorldCreation';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { createM4World } from '../../src/persistence/m4Migration';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { migrateM4WorldToM5 } from '../../src/persistence/m5Migration';
import { createInitialCivics } from '../../src/simulation/civics/nations';
import type { CivicsKnowledge } from '../../src/simulation/civics/types';

const REGISTRY = createM6ContentRegistry();
const CONTENT = m6Content(REGISTRY);
const RULES = CONTENT.rules();
const SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const S1 = 'shinobi-m3:settlement-s1';
const S4 = 'shinobi-m3:settlement-s4';
const NATION_1 = formatSequenceId('nation', 1);
const NATION_2 = formatSequenceId('nation', 2);

function assertValid(state: M6WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function stage(base: M6WorldState, mutate: (draft: M6WorldState) => void): M6WorldState {
  const draft = structuredClone(base) as M6WorldState;
  mutate(draft);
  assertValid(draft);
  return draft;
}

function contractFactsFor(state: M6WorldState): NonNullable<M6ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>;
}

function currentArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m6-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M6ArchiveEvent[]>();
  for (const event of current) {
    const candidate = event as { budgetClass?: M6BudgetClass; commandExecutionId?: string | null };
    if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined || candidate.commandExecutionId === null) continue;
    const group = groups.get(candidate.commandExecutionId) ?? [];
    group.push(event);
    groups.set(candidate.commandExecutionId, group);
  }
  const emissions: M6BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of current) {
    const candidate = event as { budgetClass?: M6BudgetClass; commandExecutionId?: string | null; payload?: Record<string, unknown> };
    if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = candidate;
    let source: M6BudgetEmission['source'];
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization' ? 'initialization' : budgetClass === 'migration' ? 'migration' : 'ordinary_command';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((entry) => entry.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const payload = candidate.payload ?? {};
    const contractId = budgetClass === 'contract_monthly'
      ? (typeof payload.contractId === 'string'
        ? payload.contractId
        : (event as { participants?: readonly { kind: string; id: string }[] }).participants?.find((p) => p.kind === 'contract')?.id ?? null)
      : null;
    emissions.push({
      budgetClass,
      source,
      commandExecutionId,
      contractId,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? String(payload.settlementId ?? '')
        : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function nextArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function advance(state: M6WorldState): { readonly state: M6WorldState; readonly events: M6EmittedEvent[] } {
  const outcome = advanceM6Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code} ${outcome.result.message}`
      : outcome.result.status;
    throw new Error(`month ${outcome.result.monthIndex} did not apply: ${detail}`);
  }
  assertValid(outcome.state);
  const events = (outcome.result.events as readonly unknown[]).map((event) => m6EmittedEventSchema.parse(event) as M6EmittedEvent);
  return { state: outcome.state, events };
}

function emittedEventView(event: M6EmittedEvent): {
  readonly type: string;
  readonly eventFormatVersion: number;
  readonly budgetClass: M6BudgetClass;
  readonly payload: Record<string, unknown>;
} {
  const candidate = event as unknown as {
    readonly type: string;
    readonly eventFormatVersion?: number;
    readonly budgetClass?: M6BudgetClass;
    readonly payload: Record<string, unknown>;
  };
  return {
    type: candidate.type,
    eventFormatVersion: candidate.eventFormatVersion ?? 0,
    budgetClass: candidate.budgetClass ?? 'initialization',
    payload: candidate.payload,
  };
}

function budgetCounts(events: readonly M6EmittedEvent[], monthIndex: number): Record<M6BudgetClass, number> {
  const counts = Object.fromEntries(M6_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0])) as Record<M6BudgetClass, number>;
  for (const event of events) {
    const view = emittedEventView(event);
    if ((event as { monthIndex?: number }).monthIndex !== monthIndex) continue;
    if (view.budgetClass in counts) counts[view.budgetClass] += 1;
  }
  return counts;
}

function accountIdOf(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

describe('M6 world creation and migration entry (strict schema)', () => {
  it('creates a strict schema-8 world with derived identity, initial civics and the v6 marker boundary', () => {
    const seed = 'm6-engine-create';
    const state = createM6World({ seed, registry: REGISTRY });
    assertValid(state);
    expect(state.schemaVersion).toBe(M6_SCHEMA_VERSION);
    expect(state.engineVersion).toBe(M6_ENGINE_VERSION);
    expect(state.schemaVersion).toBe(8);
    expect(state.engineVersion).toBe('0.8.0');
    const contentHash = REGISTRY.manifest().hash;
    expect(state.content.hash).toBe(contentHash);
    expect(REGISTRY.manifest().packs.some((pack) => pack.id === 'shinobi-m6' && pack.version === '1.0.0')).toBe(true);
    const worldId = deriveStableId('world', canonicalJson([
      M6_ENGINE_VERSION, M6_SCHEMA_VERSION, contentHash, seed, 'new',
    ]));
    const controllerId = deriveStableId('player', `${M6_ENGINE_VERSION}|${worldId}|controller|${seed}`);
    expect(state.worldId).toBe(worldId);
    expect(state.controllerId).toBe(controllerId);
    expect(state.clock.monthIndex).toBe(0);

    expect(state.civics.nations.map((nation) => nation.nationId)).toEqual([NATION_1, NATION_2]);
    expect(state.civics.nations[0]).toMatchObject({
      nationId: NATION_1,
      capitalSettlementId: S1,
      memberSettlementIds: ['shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3'],
      rulingClanId: 'shinobi-m3:clan-s1-s3',
      legitimacyBP: 6000,
    });
    expect(state.civics.nations[1]).toMatchObject({
      nationId: NATION_2,
      capitalSettlementId: S4,
      memberSettlementIds: ['shinobi-m3:settlement-s4', 'shinobi-m3:settlement-s5', 'shinobi-m3:settlement-s6'],
      rulingClanId: 'shinobi-m3:clan-s4-s6',
      legitimacyBP: 6000,
    });
    expect(state.civics.institutions).toEqual([]);
    expect(state.civics.villages).toEqual([]);
    expect(state.civics.research).toEqual([]);
    expect(state.civics.wars).toEqual([]);
    expect(state.civics.truces).toEqual([]);
    expect(state.civics.casualtiesTotal).toBe(0);
    expect(state.civics.nextNationSerial).toBe(3);
    expect(state.civics.nextInstitutionSerial).toBe(1);
    expect(state.civics.nextWarSerial).toBe(1);
    expect(state.civics.nextProjectSerial).toBe(1);
    expect(state.civics.knowledge).toHaveLength(12);
    const known = state.civics.knowledge.filter((entry) => entry.status === 'known');
    expect(known.map((entry) => entry.knowledgeId)).toEqual([
      'shinobi-m6:knowledge-01', 'shinobi-m6:knowledge-02',
      'shinobi-m6:knowledge-03', 'shinobi-m6:knowledge-04',
    ]);
    for (const entry of state.civics.knowledge) {
      expect(entry.carrierIds.length).toBeLessThanOrEqual(8);
      if (entry.status === 'known') {
        expect(entry.inventedMonthIndex).toBe(0);
        expect(entry.carrierIds.length).toBeGreaterThan(0);
      } else {
        expect(entry.inventedMonthIndex).toBeNull();
        expect(entry.inventorId).toBeNull();
      }
    }

    const marker = state.events.find((event) => event.sequence === state.worldUpgradedSequence) as unknown as {
      type: string; eventFormatVersion: number; budgetClass: string; commandExecutionId: string | null;
      payload: Record<string, unknown>;
    };
    expect(marker.type).toBe('world_upgraded');
    expect(marker.eventFormatVersion).toBe(M6_EVENT_FORMAT_VERSION);
    expect(marker.budgetClass).toBe('migration');
    expect(marker.commandExecutionId).toBeNull();
    expect(marker.payload).toMatchObject({
      sourceEngineVersion: '0.7.0',
      sourceSchemaVersion: 7,
      targetEngineVersion: '0.8.0',
      targetSchemaVersion: 8,
      targetOrigin: 'new',
      targetContentVersion: 'shinobi-m6@1.0.0',
      targetContentHash: contentHash,
    });
    expect(String(marker.payload.migrationId)).toMatch(/^[0-9a-f]{64}$/);
    const afterMarker = state.events.filter((event) => event.sequence > state.worldUpgradedSequence);
    expect(afterMarker).toHaveLength(6);
    expect(afterMarker.map((event) => (event as unknown as { type: string }).type).sort()).toEqual([
      'knowledge_invented', 'knowledge_invented', 'knowledge_invented', 'knowledge_invented',
      'nation_formed', 'nation_formed',
    ]);
    for (const event of afterMarker) {
      const view = emittedEventView(event as M6EmittedEvent);
      expect(view.eventFormatVersion).toBe(6);
      expect(view.budgetClass).toBe('initialization');
      expect((event as unknown as { commandExecutionId?: string | null }).commandExecutionId ?? null).toBeNull();
    }
    for (const event of state.events) {
      if (event.sequence < state.worldUpgradedSequence) {
        expect((event as unknown as { eventFormatVersion: number }).eventFormatVersion).toBeLessThan(6);
      }
    }
    expect(checkM6WorldInvariants(state)).toEqual([]);
    expect(() => createM6World({ seed: ' '.repeat(3), registry: REGISTRY })).toThrow(/seed/i);
  });

  it('upgrades a migrated M5 world to M6 with createInitialCivics-identical state and preserved M5 history', () => {
    const seed = 'm6-engine-migrate';
    const m4 = createM4World({ seed, registry: createM4Registry() });
    const migration = migrateM4WorldToM5(m4, m4.events, { registry: REGISTRY });
    const m5 = migration.state;
    expect(m5.origin).not.toBe('new');
    const upgraded = upgradeM5StateToM6(m5, { registry: REGISTRY, origin: 'migrated' });
    assertValid(upgraded);
    expect(upgraded.origin).toBe(`migrated:${String((upgraded.events.find((event) => event.sequence === upgraded.worldUpgradedSequence) as unknown as { payload: { migrationId: string } }).payload.migrationId)}`);
    expect(upgraded.civics).toEqual(createInitialCivics(
      {
        clock: { monthIndex: m5.clock.monthIndex },
        characters: m5.characters.map((character) => ({ characterId: character.characterId, status: character.status })),
        politics: {
          clans: m5.politics.clans.map((clan) => ({ clanId: clan.clanId, leaderCharacterId: clan.leaderCharacterId })),
          clanMemberships: m5.politics.clanMemberships.map((membership) => ({
            clanId: membership.clanId,
            characterId: membership.characterId,
            status: membership.status,
          })),
        },
      },
      {
        rules: () => ({
          legitimacy: RULES.legitimacy,
          secession: RULES.secession,
          initialNations: RULES.initialNations,
        }),
      },
    ));
    const markerSequence = m5.eventSequence + 1;
    expect(upgraded.worldUpgradedSequence).toBe(markerSequence);
    const marker = upgraded.events.find((event) => event.sequence === markerSequence) as unknown as {
      budgetClass: string; payload: Record<string, unknown>; eventFormatVersion: number;
    };
    expect(marker.budgetClass).toBe('migration');
    expect(marker.eventFormatVersion).toBe(M6_EVENT_FORMAT_VERSION);
    expect(marker.payload).toMatchObject({
      sourceWorldId: m5.worldId,
      sourceEngineVersion: '0.7.0',
      sourceSchemaVersion: 7,
      targetOrigin: upgraded.origin,
      targetEngineVersion: '0.8.0',
      targetSchemaVersion: 8,
    });
    expect(upgraded.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    const migrationId = String(marker.payload.migrationId);
    expect(upgraded.origin).toBe(`migrated:${migrationId}`);
    expect(upgraded.worldId).toBe(deriveStableId('world', canonicalJson([
      M6_ENGINE_VERSION, M6_SCHEMA_VERSION, REGISTRY.manifest().hash, seed, upgraded.origin,
    ])));
    const civicsEvents = upgraded.events.filter((event) => event.sequence > markerSequence);
    expect(civicsEvents).toHaveLength(6);
    expect(civicsEvents.every((event) => (event as unknown as { budgetClass: string }).budgetClass === 'migration')).toBe(true);
    expect(civicsEvents.every((event) => (event as unknown as { eventFormatVersion: number }).eventFormatVersion === 6)).toBe(true);
    expect(7).toBeLessThanOrEqual(M6_MAX_MIGRATION_EVENTS);
    expect(upgraded.events.slice(0, m5.events.length)).toEqual(m5.events);
  });

  it('matches createInitialCivics for a fresh M6 world exactly', () => {
    const seed = 'm6-engine-fresh-civics';
    const fresh = createM6World({ seed, registry: REGISTRY });
    expect(fresh.civics).toEqual(createInitialCivics(
      {
        clock: { monthIndex: fresh.clock.monthIndex },
        characters: fresh.characters.map((character) => ({ characterId: character.characterId, status: character.status })),
        politics: {
          clans: fresh.politics.clans.map((clan) => ({ clanId: clan.clanId, leaderCharacterId: clan.leaderCharacterId })),
          clanMemberships: fresh.politics.clanMemberships.map((membership) => ({
            clanId: membership.clanId,
            characterId: membership.characterId,
            status: membership.status,
          })),
        },
      },
      {
        rules: () => ({
          legitimacy: RULES.legitimacy,
          secession: RULES.secession,
          initialNations: RULES.initialNations,
        }),
      },
    ));
  });
});

describe('M6 monthly pipeline stages and budget guard', () => {
  it('runs M5 phases unchanged, appends M6 stages in order and merges M6-1 production per (settlement, resource)', () => {
    const base = createM6World({ seed: 'm6-engine-month', registry: REGISTRY });
    const staged = stage(base, (draft) => {
      draft.civics.institutions.push({
        institutionId: formatSequenceId('institution', 1),
        blueprintId: 'shinobi-m6:blueprint-granary',
        settlementId: S1,
        status: 'active',
        foundedMonthIndex: 0,
        roles: { steward: null },
        unpaidMonths: 0,
        vacantMonths: 0,
        decliningMonths: 0,
      });
      draft.civics.nextInstitutionSerial = 2;
    });
    const baseline = advance(base);
    const outcome = advance(staged);
    expect(outcome.state.clock.monthIndex).toBe(1);
    expect(outcome.state.revision).toBe(staged.revision + 1);
    const events = outcome.events;
    expect(emittedEventView(events[0]!).type).toBe('month_advanced');
    expect(emittedEventView(events[0]!).eventFormatVersion).toBe(6);
    const views = events.map(emittedEventView);
    expect(views.filter((event) => event.type === 'settlement_month_settled')).toHaveLength(6);

    const stageRank = (budgetClass: M6BudgetClass): number => {
      if (budgetClass === 'knowledge_monthly') return 2;
      if (budgetClass === 'institution_monthly') return 3;
      if (budgetClass === 'village_monthly') return 4;
      if (budgetClass === 'nation_monthly') return 5;
      if (budgetClass === 'war_monthly') return 6;
      return 0;
    };
    let lastM5Index = -1;
    let maxM6Index = -1;
    let maxRank = 0;
    views.forEach((view, index) => {
      const rank = stageRank(view.budgetClass);
      if (rank === 0) {
        lastM5Index = index;
        expect(maxM6Index, `M5 event ${view.type} at ${index} after M6 event at ${maxM6Index}`).toBe(-1);
      } else {
        expect(index).toBeGreaterThan(lastM5Index);
        expect(rank).toBeGreaterThanOrEqual(maxRank);
        maxRank = rank;
        maxM6Index = index;
      }
    });
    expect(views.some((view) => view.budgetClass === 'institution_monthly')).toBe(true);
    const roleChanged = views.find((view) => view.type === 'institution_role_changed');
    expect(roleChanged?.payload).toMatchObject({
      institutionId: 'institution_000001',
      slotId: 'steward',
      reason: 'assigned',
    });
    expect(outcome.state.civics.institutions[0]!.roles.steward).not.toBeNull();

    const productionForS1Food = (state: M6WorldState): number => state.economy.ledger
      .filter((entry) => entry.monthIndex === 1
        && entry.reason === 'production'
        && entry.accountId === accountIdOf(S1, 'shinobi-m3:resource-food'))
      .reduce((sum, entry) => sum + entry.delta, 0);
    expect(productionForS1Food(baseline.state)).toBe(14);
    // Granary base +3 food plus the known crop-rotation (knowledge-01) granary
    // bonus +1, merged into a single M6-1 production ledger entry.
    expect(productionForS1Food(outcome.state)).toBe(18);
    const m61ProductionEntries = outcome.state.economy.ledger.filter((entry) =>
      entry.monthIndex === 1
      && entry.reason === 'production'
      && entry.accountId === accountIdOf(S1, 'shinobi-m3:resource-food')
      && entry.delta === 4);
    expect(m61ProductionEntries).toHaveLength(1);

    const counts = budgetCounts(events, 1);
    expect(Object.keys(counts)).toHaveLength(18);
    for (const budgetClass of M6_EVENT_BUDGET_CLASSES) {
      expect(counts[budgetClass]).toBeGreaterThanOrEqual(0);
      expect(counts[budgetClass]).toBeLessThanOrEqual(M6_MONTHLY_CLASS_CAPS[budgetClass]);
    }
    expect(M6_BUDGET_SOURCE_CLASSES.advance).toContain('institution_monthly');
    const budget = checkM6EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: currentArchive(outcome.state).budget.emissions,
    });
    expect(budget).toEqual({ ok: true });
  });

  it('dissolves a vacant archive after the fixed M6-2 -> M6-3 seam and emits knowledge_lost(archive_dissolved) on the next M6-2', () => {
    const base = createM6World({ seed: 'm6-engine-knowledge-loss', registry: REGISTRY });
    const inventorId = String(base.characters.find((character) => character.status === 'living')!.characterId);
    const staged = stage(base, (draft) => {
      draft.civics.institutions.push({
        institutionId: formatSequenceId('institution', 1),
        blueprintId: 'shinobi-m6:blueprint-archive',
        settlementId: S1,
        status: 'active',
        foundedMonthIndex: 0,
        roles: { keeper: null },
        unpaidMonths: 0,
        vacantMonths: RULES.blueprintLifecycle.vacantMonthsToDissolve - 1,
        decliningMonths: 0,
      });
      draft.civics.nextInstitutionSerial = 2;
      // No adult candidate remains in the host province, so the vacant
      // keeper slot cannot be refilled and the archive dissolves this month.
      for (const character of draft.characters) character.locationId = 'shinobi-m3:province-p7';
      const entry = draft.civics.knowledge.find((item) => item.knowledgeId === 'shinobi-m6:knowledge-05')!;
      Object.assign(entry, {
        status: 'known',
        inventedMonthIndex: 0,
        inventorId,
        carrierIds: [],
        archivedInInstitutionId: 'institution_000001',
      } satisfies Partial<CivicsKnowledge>);
    });
    const first = advance(staged);
    expect(first.state.civics.institutions.some((entry) => entry.institutionId === 'institution_000001')).toBe(false);
    const firstView = first.events.map(emittedEventView);
    expect(firstView.some((event) => event.type === 'knowledge_lost')).toBe(false);
    expect(firstView.some((event) => event.type === 'institution_status_changed')).toBe(true);
    const detached = first.state.civics.knowledge.find((entry) => entry.knowledgeId === 'shinobi-m6:knowledge-05')!;
    expect(detached.status).toBe('known');
    expect(detached.archivedInInstitutionId).toBeNull();

    const second = advance(first.state);
    const lost = second.events.map(emittedEventView).find((event) => event.type === 'knowledge_lost');
    expect(lost).toBeDefined();
    expect(lost!.budgetClass).toBe('knowledge_monthly');
    expect(lost!.payload).toMatchObject({ knowledgeId: 'shinobi-m6:knowledge-05', reason: 'archive_dissolved' });
    const updated = second.state.civics.knowledge.find((entry) => entry.knowledgeId === 'shinobi-m6:knowledge-05')!;
    expect(updated.status).toBe('lost');
    expect(updated.carrierIds).toEqual([]);
  });

  it('emits war_campaign_resolved and nation_ruler_changed with strict v6 schemas in monthly stages', () => {
    const base = createM6World({ seed: 'm6-engine-war-month', registry: REGISTRY });
    const staged = stage(base, (draft) => {
      draft.civics.wars.push({
        warId: formatSequenceId('war', 1),
        aggressorNationId: NATION_1,
        defenderNationId: NATION_2,
        declaredMonthIndex: 0,
        score: 0,
        cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
        vacantMonthsA: 0,
        vacantMonthsD: 0,
      });
      draft.civics.nextWarSerial = 2;
      const nation = draft.civics.nations.find((entry) => entry.nationId === NATION_1)!;
      nation.lastKnownRulerId = null;
    });
    const outcome = advance(staged);
    const views = outcome.events.map(emittedEventView);
    const campaign = views.find((event) => event.type === 'war_campaign_resolved');
    expect(campaign).toBeDefined();
    expect(campaign!.budgetClass).toBe('war_monthly');
    expect(campaign!.payload).toMatchObject({ warId: 'war_000001' });
    const rulerChanged = views.find((event) => event.type === 'nation_ruler_changed');
    expect(rulerChanged).toBeDefined();
    expect(rulerChanged!.budgetClass).toBe('nation_monthly');
    expect(rulerChanged!.payload).toMatchObject({ nationId: NATION_1, previousRulerId: null });
    const war = outcome.state.civics.wars[0];
    expect(war).toBeDefined();
    expect(war!.cost.foodA + war!.cost.foodD).toBeGreaterThan(0);
    expect(war!.cost.matsA + war!.cost.matsD).toBeGreaterThan(0);
  });

  it('rejects unknown budget classes and mismatched source/class pairings', () => {
    const monthOpen: M6BudgetEmission[] = [
      { budgetClass: 'inherited_pipeline', source: 'advance', commandExecutionId: 'advance', contractId: null, settlementId: null },
      ...Array.from({ length: 6 }, (_, index) => ({
        budgetClass: 'economy_monthly' as const,
        source: 'advance' as const,
        commandExecutionId: 'advance',
        contractId: null,
        settlementId: `settlement_${index}`,
      })),
    ];
    const unknown = checkM6EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: [
        ...monthOpen,
        {
          budgetClass: 'not_a_budget_class' as M6BudgetClass,
          source: 'ordinary_command',
          commandExecutionId: 'cmd-bad',
          contractId: null,
          settlementId: null,
        },
      ],
    });
    expect(unknown).toMatchObject({ ok: false });
    const mismatched = checkM6EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: [
        ...monthOpen,
        {
          budgetClass: 'institution_monthly',
          source: 'ordinary_command',
          commandExecutionId: 'cmd-mismatch',
          contractId: null,
          settlementId: null,
        },
      ],
    });
    expect(mismatched).toMatchObject({ ok: false });
    const valid = checkM6EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: [
        ...monthOpen,
        {
          budgetClass: 'institution_monthly',
          source: 'advance',
          commandExecutionId: 'advance',
          contractId: null,
          settlementId: null,
        },
      ],
    });
    expect(valid).toEqual({ ok: true });
  });
});

describe('M6 query surface', () => {
  it('returns sorted read-only projections for all six §6.2 queries including cumulative war costs', () => {
    const base = createM6World({ seed: 'm6-engine-queries', registry: REGISTRY });
    const staged = stage(base, (draft) => {
      draft.civics.wars.push({
        warId: formatSequenceId('war', 1),
        aggressorNationId: NATION_1,
        defenderNationId: NATION_2,
        declaredMonthIndex: 0,
        score: 1,
        cost: { foodA: 12, matsA: 3, foodD: 8, matsD: 2, casualtiesA: 15, casualtiesD: 20 },
        vacantMonthsA: 0,
        vacantMonthsD: 0,
      });
      draft.civics.nextWarSerial = 2;
    });
    const beforeHash = hashM6WorldState(staged);
    const nations = listNations(staged);
    expect(nations.map((row) => row.nationId)).toEqual([NATION_1, NATION_2]);
    expect(nations[0]).toMatchObject({
      capitalSettlementId: S1,
      memberSettlementIds: ['shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3'],
      rulingClanId: 'shinobi-m3:clan-s1-s3',
      legitimacyBP: 6000,
      atWar: true,
      warId: 'war_000001',
      warRole: 'aggressor',
      truceUntilMonthIndex: null,
    });
    expect(nations[1]).toMatchObject({ atWar: true, warRole: 'defender' });
    const settlements = listSettlementsCivics(staged);
    expect(settlements.map((row) => row.settlementId)).toEqual([
      'shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3',
      'shinobi-m3:settlement-s4', 'shinobi-m3:settlement-s5', 'shinobi-m3:settlement-s6',
    ]);
    expect(settlements[0]).toMatchObject({
      settlementId: S1,
      provinceId: 'shinobi-m1:location-hidden-leaf',
      population: 1000,
      nationId: NATION_1,
      isVillage: false,
      villageSerial: null,
      authorityOfficeId: 'shinobi-m3:office-authority-s1',
      institutionIds: [],
    });
    expect(settlements[0]!.authorityHolderId).not.toBeNull();
    const knowledge = listKnowledge(staged);
    expect(knowledge).toHaveLength(12);
    expect(knowledge[0]).toMatchObject({
      knowledgeId: 'shinobi-m6:knowledge-01',
      status: 'known',
      carrierCount: 2,
      isArchived: false,
      archivedInInstitutionId: null,
    });
    expect(knowledge[4]).toMatchObject({
      knowledgeId: 'shinobi-m6:knowledge-05',
      status: 'unknown',
      carrierCount: 0,
    });
    expect(listInstitutions(staged)).toEqual([]);
    expect(listResearch(staged)).toEqual([]);
    const wars = listWars(staged);
    expect(wars).toHaveLength(1);
    expect(wars[0]).toMatchObject({
      warId: 'war_000001',
      aggressorNationId: NATION_1,
      defenderNationId: NATION_2,
      declaredMonthIndex: 0,
      durationMonths: 1,
      score: 1,
      cost: { foodA: 12, matsA: 3, foodD: 8, matsD: 2, casualtiesA: 15, casualtiesD: 20 },
      totalFood: 20,
      totalMaterials: 5,
      totalCasualties: 35,
    });
    // Query functions are read-only: the staged state hash is unchanged.
    expect(hashM6WorldState(staged)).toBe(beforeHash);
    expect(checkM6WorldInvariants(staged)).toEqual([]);
  });
});
